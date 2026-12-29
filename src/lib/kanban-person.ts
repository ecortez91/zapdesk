/**
 * The Kanban board's person grouping (`/kanban?groupBy=person`), and one
 * person's board (#751): `/kanban?person=<who>` keeps just that person's
 * group, the way `?project=` keeps one project (#7377).
 *
 * `<who>` is matched against the people on the board -- display name or
 * email, without regard to case -- and a part of a name is enough when only
 * one person has it. Anything else is left for the board to explain.
 */
import type { StandupData, StandupWorkItem, User } from '@/types';

/** The heading of the group for cards with no one to show them under. */
export const UNASSIGNED_GROUP = 'Unassigned';

/**
 * Which person group a card goes in: its assignee's display name, or
 * Unassigned when there is none.
 *
 * Checked as a string, not merely for truthiness: the groups are sorted with
 * `localeCompare`, and an assignee whose name came through as anything else
 * (a whole identity, a number) threw there and blanked the person view while
 * the project view, which never reads the name, stayed up (#792).
 */
export function personGroupName(assignee: Partial<User> | null | undefined): string {
  const name = assignee?.displayName;
  return typeof name === 'string' && name ? name : UNASSIGNED_GROUP;
}

/** The Person-view group a card is in: `personGroupName` of its assignee. */
export function personNameOf(item: StandupWorkItem): string {
  return personGroupName(item.assignee);
}

/** Someone with a group on the Person view. */
export interface BoardPerson {
  /** The group's name: the assignee's display name. */
  name: string;
  /** Their email addresses as the cards carry them, any case. */
  emails: Iterable<string>;
}

/** What `?person=` found on the board. */
export type PersonMatch =
  | { kind: 'match'; name: string }
  | { kind: 'none'; requested: string }
  | { kind: 'ambiguous'; requested: string; names: string[] }
  /** Someone the organisation knows, with no cards under the board's filters. */
  | { kind: 'no-cards'; name: string }
  /** Not on the board, and the organisation's people are not read yet, or failed to be. */
  | { kind: 'unchecked'; requested: string; roster: 'loading' | 'error' };

/** Text as matching sees it: no accents, single spaces, lower case. */
function normalise(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The person an address asks for, among the people on the board.
 *
 * A whole display name or email wins outright; otherwise a part of a display
 * name counts when exactly one person has it. Two or more people sharing the
 * part, or an email two groups share, is not a match -- guessing would show
 * the wrong person's work -- so the board can say who matched instead.
 * Accents and extra spaces are ignored. Null when no person is asked for.
 */
export function matchPerson(
  requested: string | null,
  people: readonly BoardPerson[]
): PersonMatch | null {
  const wanted = normalise(requested ?? '');
  if (!wanted) return null;
  const typed = requested!.trim();
  const pick = (found: readonly BoardPerson[]): PersonMatch | null => {
    if (found.length === 1) return { kind: 'match', name: found[0].name };
    if (found.length > 1) {
      return {
        kind: 'ambiguous',
        requested: typed,
        names: found.map((p) => p.name).sort((a, b) => a.localeCompare(b)),
      };
    }
    return null;
  };

  // The group's own name, as the picker and the board's links write it, wins
  // first: "Zoë Alvarez" and "Zoe Alvarez" each reach their own board.
  const asTyped = pick(people.filter((p) => p.name === typed || p.name.trim() === typed));
  if (asTyped?.kind === 'match') return asTyped;

  const exact = people.filter(
    (p) =>
      normalise(p.name) === wanted ||
      Array.from(p.emails).some((email) => normalise(email) === wanted)
  );
  return (
    pick(exact) ??
    pick(people.filter((p) => normalise(p.name).includes(wanted))) ?? {
      kind: 'none',
      requested: typed,
    }
  );
}

/**
 * `matchPerson` on the board, telling someone real who simply has no cards
 * under the current filters (another project, the current sprint) from a name
 * nobody has. `known` is everyone the organisation knows of; `roster` says
 * whether the organisation's part of it has been read, since without it "no
 * one" is not known.
 */
export function findPersonOnBoard(
  requested: string | null,
  onBoard: readonly BoardPerson[],
  known: readonly BoardPerson[],
  roster: 'loading' | 'ready' | 'error' = 'ready'
): PersonMatch | null {
  const match = matchPerson(requested, onBoard);
  if (match?.kind !== 'none') return match;
  // One entry per person: someone with cards and in the organisation is
  // listed twice, and must not read as two people.
  const elsewhere = matchPerson(requested, mergePeople(known));
  if (elsewhere?.kind === 'ambiguous') return elsewhere;
  if (elsewhere?.kind === 'match') {
    // Found by an email only the roster has: a card whose identity lookup
    // failed keeps the name but no email, so the group may be here after all.
    return onBoard.some((p) => p.name === elsewhere.name)
      ? elsewhere
      : { kind: 'no-cards', name: elsewhere.name };
  }
  return roster === 'ready' ? match : { kind: 'unchecked', requested: match.requested, roster };
}

/** One entry per group name, every email kept, in first-seen order. */
export function mergePeople(people: readonly BoardPerson[]): BoardPerson[] {
  const byName = new Map<string, Set<string>>();
  for (const person of people) {
    const emails = byName.get(person.name) ?? new Set<string>();
    for (const email of person.emails) emails.add(email);
    byName.set(person.name, emails);
  }
  return Array.from(byName, ([name, emails]) => ({ name, emails: [...emails] }));
}

/** The board with only the cards `keep` accepts, the tiles counted again from what remains. */
function narrowStandup(data: StandupData, keep: (item: StandupWorkItem) => boolean): StandupData {
  const projects = data.projects
    .map((p) => ({
      ...p,
      columns: p.columns.map((c) => ({ ...c, items: c.items.filter(keep) })),
    }))
    .filter((p) => p.columns.some((c) => c.items.length > 0));
  const columnCounts: Record<string, number> = {};
  for (const column of data.columns) columnCounts[column.name] = 0;
  for (const p of projects) {
    for (const column of p.columns) {
      columnCounts[column.name] = (columnCounts[column.name] ?? 0) + column.items.length;
    }
  }
  return { ...data, projects, summary: { columnCounts, projectCount: projects.length } };
}

/** The board narrowed to one person's cards, with the tiles counted again from what remains. */
export function filterStandupByPerson(
  data: StandupData | null,
  person: string | null
): StandupData | null {
  if (!data || !person) return data;
  return narrowStandup(data, (item) => personNameOf(item) === person);
}

/**
 * The board with no cards: what the tiles count when `?person=` names nobody
 * the board can show, so a mistyped link never reads as the team's totals.
 */
export function emptyStandup(data: StandupData | null): StandupData | null {
  return data && narrowStandup(data, () => false);
}
