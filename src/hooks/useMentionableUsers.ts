'use client';

import { useCallback, useEffect, useState } from 'react';
import type { User } from '@/types';
import { useOrganization } from '@/components/providers/OrganizationProvider';

/**
 * Display names of everyone who can be `@mentioned`.
 *
 * The comment renderer needs this as much as the editor does: without it,
 * where a mention ends has to be guessed from the prose, which is what made
 * "@Jane Doe Please review" highlight the word "Please" and truncated
 * "@Ludwig van Beethoven" at its first word. See the note in `lib/mentions`.
 *
 * Cached at module scope rather than per component. A ticket page renders a
 * comment list and an editor, and every dialog mounts more of both — each of
 * which would otherwise fetch the same rarely-changing roster. Each Azure
 * DevOps organization has its own roster, so the cache is per organization.
 */
/** Someone in the organisation: their display name, and their email when known. */
export interface OrganizationPerson {
  name: string;
  emails: string[];
}

/** One organisation's roster, read once and shared by both hooks below. */
interface Roster {
  people: OrganizationPerson[];
  /** The display names alone, built once so `useMentionableUsers` keeps one array. */
  names: string[];
}

const EMPTY: Roster = { people: [], names: [] };
const cache = new Map<string, Roster>();
const inFlight = new Map<string, Promise<Roster | null>>();

/** The roster, or null when it could not be read. A failure is not cached, so asking again retries. */
async function loadRoster(org: string): Promise<Roster | null> {
  const cached = cache.get(org);
  if (cached) return cached;
  const pending = inFlight.get(org);
  if (pending) return pending;

  const request = (async () => {
    try {
      const response = await fetch('/api/devops/users', { headers: { 'x-devops-org': org } });
      if (!response.ok) throw new Error(`Failed to fetch users: ${response.status}`);
      const data = await response.json();
      const people = ((data.users ?? []) as User[])
        .filter((u) => Boolean(u.displayName && u.displayName.trim()))
        .map((u) => ({
          name: u.displayName,
          emails: u.email?.trim() ? [u.email.trim()] : [],
        }));
      const roster = { people, names: people.map((p) => p.name) };
      cache.set(org, roster);
      return roster;
    } catch (error) {
      // Never break rendering over this. Without the list, mentions fall back
      // to a single token — less highlighting, nothing incorrect.
      console.error('Failed to fetch mentionable users:', error);
      return null;
    } finally {
      inFlight.delete(org);
    }
  })();
  inFlight.set(org, request);
  return request;
}

/** Whether the roster has been read: an empty roster and a failed read are not the same. */
export type RosterStatus = 'loading' | 'ready' | 'error';

interface RosterState {
  roster: Roster;
  status: RosterStatus;
  /** Ask for the roster again, after a failed read. */
  retry: () => void;
}

/**
 * The selected organisation's roster. Kept together with the organisation it
 * belongs to, so after a switch the previous organisation's people are never
 * returned while the new list loads (#751). `enabled: false` skips the request.
 */
function useRoster(enabled: boolean): RosterState {
  const { selectedOrganization } = useOrganization();
  const org = selectedOrganization?.accountName;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    org: string;
    attempt: number;
    roster: Roster | null;
  } | null>(() => {
    const cached = org ? cache.get(org) : undefined;
    return org && cached ? { org, attempt: 0, roster: cached } : null;
  });
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!org || !enabled) return;
    let active = true;
    loadRoster(org).then((roster) => {
      if (active) setState({ org, attempt, roster });
    });
    return () => {
      active = false;
    };
  }, [org, enabled, attempt]);

  if (!enabled || !org) return { roster: EMPTY, status: 'loading', retry };
  const cached = cache.get(org);
  if (cached) return { roster: cached, status: 'ready', retry };
  // A failed read stands until the retry it asked for has answered.
  if (state?.org === org && state.attempt === attempt && !state.roster) {
    return { roster: EMPTY, status: 'error', retry };
  }
  return { roster: EMPTY, status: 'loading', retry };
}

export function useMentionableUsers(): string[] {
  return useRoster(true).roster.names;
}

/**
 * Everyone in the selected organisation, with their email: lets the Kanban
 * board tell someone real with no cards from a name nobody has (#751). Pass
 * `false` to skip the request when it is not needed. `status` tells a roster
 * still loading or that failed to load from an empty one, and `retry` asks
 * for it again.
 */
export function useOrganizationPeople(enabled = true): {
  people: OrganizationPerson[];
  status: RosterStatus;
  retry: () => void;
} {
  const { roster, status, retry } = useRoster(enabled);
  return { people: roster.people, status, retry };
}
