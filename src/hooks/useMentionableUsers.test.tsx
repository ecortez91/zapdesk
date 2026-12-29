// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup, waitFor, act } from '@testing-library/react';

/**
 * The organisation's people, behind @mentions and behind the Kanban board's
 * `?person=` links (#751). One request per organisation serves both hooks.
 *
 * The cache lives at module scope for the page's lifetime, so each test uses
 * an organisation of its own.
 */

let selectedOrganization: { accountName: string } | null = null;

vi.mock('@/components/providers/OrganizationProvider', () => ({
  useOrganization: () => ({ selectedOrganization }),
}));

const { useMentionableUsers, useOrganizationPeople } = await import('./useMentionableUsers');

const rosters: Record<string, { displayName: string; email: string }[]> = {
  OrgShared: [{ displayName: 'Sam Taylor', email: 'sam.taylor@example.com' }],
  OrgA: [{ displayName: 'Alex Morgan', email: 'alex.morgan@example.com' }],
  OrgLazy: [{ displayName: 'Sam Taylor', email: 'sam.taylor@example.com' }],
  OrgRetry: [{ displayName: 'Sam Taylor', email: 'sam.taylor@example.com' }],
};

/** Organisations whose roster request never answers, to catch a stale list. */
const pending = new Set(['OrgB']);
/** Organisations whose roster request fails, until they are taken out. */
const failing = new Set(['OrgDown', 'OrgMentions', 'OrgRetry']);

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    const org = (init?.headers as Record<string, string>)['x-devops-org'];
    if (pending.has(org)) return new Promise<Response>(() => {});
    if (failing.has(org)) {
      return Promise.resolve({ ok: false, status: 503, json: async () => ({}) } as Response);
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ users: rosters[org] ?? [] }),
    } as Response);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(cleanup);

describe('useOrganizationPeople (#751)', () => {
  it('gives names with emails, from the same single request as the mention names', async () => {
    selectedOrganization = { accountName: 'OrgShared' };
    const { result } = renderHook(() => ({
      people: useOrganizationPeople().people,
      names: useMentionableUsers(),
    }));

    await waitFor(() => expect(result.current.people).toHaveLength(1));
    expect(result.current.people).toEqual([
      { name: 'Sam Taylor', emails: ['sam.taylor@example.com'] },
    ]);
    expect(result.current.names).toEqual(['Sam Taylor']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never gives the previous organisation's people after a switch", async () => {
    selectedOrganization = { accountName: 'OrgA' };
    const { result, rerender } = renderHook(() => ({
      people: useOrganizationPeople().people,
      names: useMentionableUsers(),
    }));
    await waitFor(() => expect(result.current.names).toEqual(['Alex Morgan']));

    selectedOrganization = { accountName: 'OrgB' };
    rerender();

    expect(result.current.names).toEqual([]);
    expect(result.current.people).toEqual([]);
  });

  it('does not fetch until it is enabled', async () => {
    selectedOrganization = { accountName: 'OrgLazy' };
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useOrganizationPeople(enabled).people,
      { initialProps: { enabled: false } }
    );

    expect(result.current).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // A failed lookup is not an empty organisation: the Kanban board must not
  // call a roster-only person unknown because of it.
  it('says the roster is loading, then ready', async () => {
    selectedOrganization = { accountName: 'OrgShared' };
    const { result } = renderHook(() => useOrganizationPeople());

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.people).toHaveLength(1);
  });

  it('starts as loading before the roster answers', () => {
    selectedOrganization = { accountName: 'OrgB' };
    const { result } = renderHook(() => useOrganizationPeople());

    expect(result.current).toMatchObject({ people: [], status: 'loading' });
  });

  it('reports a failed lookup as an error, not an empty roster', async () => {
    selectedOrganization = { accountName: 'OrgDown' };
    const { result } = renderHook(() => useOrganizationPeople());

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.people).toEqual([]);
  });

  it('asks again on retry, and is ready once the service is back', async () => {
    selectedOrganization = { accountName: 'OrgRetry' };
    const { result } = renderHook(() => useOrganizationPeople());
    await waitFor(() => expect(result.current.status).toBe('error'));

    failing.delete('OrgRetry');
    act(() => result.current.retry());

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.people).toEqual([
      { name: 'Sam Taylor', emails: ['sam.taylor@example.com'] },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the mention names empty when the lookup fails', async () => {
    selectedOrganization = { accountName: 'OrgMentions' };
    const { result } = renderHook(() => useMentionableUsers());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual([]);
  });
});
