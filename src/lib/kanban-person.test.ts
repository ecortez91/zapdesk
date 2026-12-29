import { describe, it, expect } from 'vitest';
import {
  emptyStandup,
  filterStandupByPerson,
  findPersonOnBoard,
  matchPerson,
  mergePeople,
  personGroupName,
  personNameOf,
  UNASSIGNED_GROUP,
  type BoardPerson,
} from './kanban-person';
import { assigneeEmails, pullRequestsForGroup, summariseGroupActivity } from './activity-summary';
import { activityHref } from './pull-request-filters';
import type {
  PullRequestActivity,
  StandupColumn,
  StandupData,
  StandupWorkItem,
  User,
} from '@/types';

// /kanban?groupBy=person showed Next.js's client-side exception page instead
// of the board (#792). These are the data shapes the person view reads that
// the project view does not, each of which threw before.

function card(id: number, assignee?: unknown): StandupWorkItem {
  return {
    id,
    title: `Item ${id}`,
    state: 'Active',
    stateCategory: 'InProgress',
    workItemType: 'Task',
    assignee: assignee as User | undefined,
    updatedAt: '2026-10-16T09:00:00Z',
    createdAt: '2026-10-16T09:00:00Z',
    project: 'Contoso',
    devOpsUrl: '',
    tags: [],
  };
}

const columns = (items: StandupWorkItem[]): StandupColumn[] => [
  { name: 'Active', category: 'InProgress', items },
];

/** A pull request as it might arrive, fields missing or malformed. */
function looseRow(fields: Record<string, unknown>): PullRequestActivity {
  return {
    id: 1,
    title: 'Fix the thing',
    project: 'Contoso',
    repository: 'web',
    url: 'https://example.com/pr/1',
    createdAt: '2026-10-16T09:00:00Z',
    activity: ['created'],
    workItemIds: [],
    ...fields,
  } as unknown as PullRequestActivity;
}

describe('personGroupName (#792)', () => {
  it('uses the assignee display name', () => {
    expect(personGroupName({ id: '1', displayName: 'Alex Morgan', email: '' })).toBe('Alex Morgan');
  });

  it.each([
    ['no assignee', undefined],
    ['a null assignee', null],
    ['an assignee with no display name', { id: '1', email: 'alex@example.com' }],
    ['an empty display name', { id: '1', displayName: '', email: '' }],
    ['a display name that is not a string', { id: '1', displayName: 42, email: '' }],
    ['a whole identity as the display name', { id: '1', displayName: { name: 'x' }, email: '' }],
  ])('puts %s under Unassigned', (_label, assignee) => {
    expect(personGroupName(assignee as Partial<User> | null | undefined)).toBe(UNASSIGNED_GROUP);
  });

  it('gives names that sort with localeCompare, whatever the assignee holds', () => {
    const names = [card(1, { displayName: 42 }), card(2, 'Sam Taylor'), card(3)].map((c) =>
      personGroupName(c.assignee)
    );
    expect(() => names.sort((a, b) => a.localeCompare(b))).not.toThrow();
  });
});

describe('person-view activity with incomplete data (#792)', () => {
  it('skips a pull request with no author instead of throwing', () => {
    const rows = [
      looseRow({ id: 1, author: undefined }),
      looseRow({ id: 2, author: null }),
      looseRow({ id: 3, author: { id: 'a', displayName: 'Alex Morgan', email: '' } }),
    ];
    expect(pullRequestsForGroup(rows, 'person', 'Alex Morgan').map((p) => p.id)).toEqual([3]);
  });

  it('copes with an author whose name or email is missing or not a string', () => {
    const rows = [
      looseRow({ id: 1, author: { id: 'a' } }),
      looseRow({ id: 2, author: { id: 'b', displayName: 7, email: 7 } }),
      looseRow({ id: 3, author: { id: 'c', email: 'Alex@Example.com ' } }),
    ];
    expect(
      pullRequestsForGroup(rows, 'person', 'Alex Morgan', new Set(['alex@example.com'])).map(
        (p) => p.id
      )
    ).toEqual([3]);
  });

  it('reads no emails from assignees without a usable one', () => {
    const emails = assigneeEmails(
      columns([
        card(1),
        card(2, { displayName: 'Alex Morgan' }),
        card(3, { displayName: 'Sam Taylor', email: null }),
        card(4, { displayName: 'Sam Taylor', email: 12 }),
        card(5, { displayName: 'Sam Taylor', email: ' Sam@Example.com' }),
      ])
    );
    expect([...emails]).toEqual(['sam@example.com']);
  });

  it('summarises a pull request with no activity or work item list', () => {
    const summary = summariseGroupActivity(
      columns([card(1, { displayName: 'Alex Morgan' })]),
      [looseRow({ activity: undefined, workItemIds: undefined })],
      Date.parse('2026-10-15T12:00:00Z')
    );
    expect(summary.pullRequests).toEqual({ created: 0, updated: 0, merged: 0 });
  });

  it('builds the person link when a pull request has no author', () => {
    const href = activityHref(
      { org: 'contoso', sources: 'both', since: '2026-10-15T12:00:00Z', person: 'Alex Morgan' },
      [
        looseRow({ author: undefined }),
        looseRow({ author: { id: 'gh-1', displayName: 'alexm', email: '' } }),
      ],
      'created'
    );
    const params = new URL(href, 'https://example.com').searchParams;
    expect(params.get('person')).toBe('Alex Morgan');
    expect(params.getAll('authorId')).toEqual(['gh-1']);
  });
});

const people: BoardPerson[] = [
  { name: 'Alex Morgan', emails: ['alex.morgan@example.com'] },
  { name: 'Sam Taylor', emails: ['Sam.Taylor@example.com'] },
  { name: 'Samira Khan', emails: ['samira@example.com'] },
  { name: 'Unassigned', emails: [] },
];

describe('matchPerson (#751)', () => {
  it('matches a whole display name, whatever its case', () => {
    expect(matchPerson('sam taylor', people)).toEqual({ kind: 'match', name: 'Sam Taylor' });
  });

  it('matches an email, whatever its case', () => {
    expect(matchPerson('SAM.TAYLOR@EXAMPLE.COM', people)).toEqual({
      kind: 'match',
      name: 'Sam Taylor',
    });
  });

  it('matches a part of a name that only one person has', () => {
    expect(matchPerson('  morgan ', people)).toEqual({ kind: 'match', name: 'Alex Morgan' });
  });

  it('prefers a whole name to a part another name shares', () => {
    const twins: BoardPerson[] = [
      { name: 'Sam', emails: [] },
      { name: 'Sam Taylor', emails: [] },
    ];
    expect(matchPerson('sam', twins)).toEqual({ kind: 'match', name: 'Sam' });
  });

  it('says who matched when a part fits more than one person', () => {
    expect(matchPerson('sam', people)).toEqual({
      kind: 'ambiguous',
      requested: 'sam',
      names: ['Sam Taylor', 'Samira Khan'],
    });
  });

  it('reports no one when nobody fits, keeping the text as typed', () => {
    expect(matchPerson(' Jordan ', people)).toEqual({ kind: 'none', requested: 'Jordan' });
  });

  it('does not match a part of an email', () => {
    expect(matchPerson('example.com', people)).toEqual({
      kind: 'none',
      requested: 'example.com',
    });
  });

  it('ignores accents and extra spaces', () => {
    const accented: BoardPerson[] = [{ name: 'Zoë  Álvarez', emails: [] }];
    expect(matchPerson('zoe alvarez', accented)).toEqual({ kind: 'match', name: 'Zoë  Álvarez' });
    expect(matchPerson('ALVAREZ', accented)).toEqual({ kind: 'match', name: 'Zoë  Álvarez' });
  });

  it('calls an email two groups share ambiguous rather than taking the first', () => {
    const shared: BoardPerson[] = [
      { name: 'Jordan Lee', emails: ['jordan@example.com'] },
      { name: 'J. Lee', emails: ['jordan@example.com'] },
    ];
    expect(matchPerson('jordan@example.com', shared)).toEqual({
      kind: 'ambiguous',
      requested: 'jordan@example.com',
      names: ['J. Lee', 'Jordan Lee'],
    });
  });

  it('tells apart names that differ only by accents or case when asked exactly', () => {
    const lookalikes: BoardPerson[] = [
      { name: 'Zoë Alvarez', emails: [] },
      { name: 'Zoe Alvarez', emails: [] },
    ];
    expect(matchPerson('Zoë Alvarez', lookalikes)).toEqual({ kind: 'match', name: 'Zoë Alvarez' });
    expect(matchPerson('Zoe Alvarez', lookalikes)).toEqual({ kind: 'match', name: 'Zoe Alvarez' });
    // A loose request still does not guess.
    expect(matchPerson('zoe alvarez', lookalikes)).toEqual({
      kind: 'ambiguous',
      requested: 'zoe alvarez',
      names: ['Zoe Alvarez', 'Zoë Alvarez'],
    });
  });

  it('asks for no one when the parameter is missing or blank', () => {
    expect(matchPerson(null, people)).toBeNull();
    expect(matchPerson('   ', people)).toBeNull();
  });
});

const personCard = (id: number, displayName?: string): StandupWorkItem =>
  ({
    id,
    assignee: displayName ? { id: `u${id}`, displayName, email: `${id}@example.com` } : undefined,
  }) as StandupWorkItem;

const board = {
  date: '2026-12-08',
  columns: [
    { name: 'New', category: 'Proposed' },
    { name: 'Active', category: 'InProgress' },
  ],
  projects: [
    {
      projectName: 'Contoso Ltd',
      columns: [
        { name: 'New', category: 'Proposed', items: [personCard(1, 'Alex Morgan'), personCard(2)] },
        { name: 'Active', category: 'InProgress', items: [personCard(3, 'Sam Taylor')] },
      ],
    },
    {
      projectName: 'ABC Inc',
      columns: [{ name: 'Active', category: 'InProgress', items: [personCard(4, 'Alex Morgan')] }],
    },
  ],
  summary: { columnCounts: { New: 2, Active: 2 }, projectCount: 2 },
} as unknown as StandupData;

describe('filterStandupByPerson (#751)', () => {
  it("keeps only that person's cards and recounts the tiles", () => {
    const narrowed = filterStandupByPerson(board, 'Alex Morgan')!;
    const ids = narrowed.projects.flatMap((p) =>
      p.columns.flatMap((c) => c.items.map((i) => i.id))
    );
    expect(ids).toEqual([1, 4]);
    expect(narrowed.summary).toEqual({ columnCounts: { New: 1, Active: 1 }, projectCount: 2 });
  });

  it('drops projects the person has nothing in', () => {
    const narrowed = filterStandupByPerson(board, 'Sam Taylor')!;
    expect(narrowed.projects.map((p) => p.projectName)).toEqual(['Contoso Ltd']);
    expect(narrowed.summary.projectCount).toBe(1);
  });

  it('can narrow to the Unassigned group', () => {
    const narrowed = filterStandupByPerson(board, personNameOf(personCard(9)))!;
    expect(narrowed.summary.columnCounts).toEqual({ New: 1, Active: 0 });
  });

  it('leaves the board alone when no person is chosen', () => {
    expect(filterStandupByPerson(board, null)).toBe(board);
    expect(filterStandupByPerson(null, 'Alex Morgan')).toBeNull();
  });
});

describe('findPersonOnBoard (#751)', () => {
  const onBoard: BoardPerson[] = [{ name: 'Alex Morgan', emails: [] }];
  const known: BoardPerson[] = [
    { name: 'Alex Morgan', emails: [] },
    { name: 'Sam Taylor', emails: ['sam.taylor@example.com'] },
  ];

  it('finds someone with cards on the board', () => {
    expect(findPersonOnBoard('alex', onBoard, known)).toEqual({
      kind: 'match',
      name: 'Alex Morgan',
    });
  });

  it('tells a known person with no cards here from someone unknown', () => {
    expect(findPersonOnBoard('sam', onBoard, known)).toEqual({
      kind: 'no-cards',
      name: 'Sam Taylor',
    });
    expect(findPersonOnBoard('sam.taylor@example.com', onBoard, known)).toEqual({
      kind: 'no-cards',
      name: 'Sam Taylor',
    });
  });

  it('counts one person once when they are listed twice (cards and organisation)', () => {
    const twice: BoardPerson[] = [
      { name: 'Alex Morgan', emails: ['alex.morgan@example.com'] },
      { name: 'Alex Morgan', emails: [] },
    ];
    for (const requested of ['Alex Morgan', 'alex', 'alex.morgan@example.com']) {
      expect(findPersonOnBoard(requested, [], twice)).toEqual({
        kind: 'no-cards',
        name: 'Alex Morgan',
      });
    }
  });

  it('finds an organisation-only person by email', () => {
    expect(
      findPersonOnBoard(
        'sam.taylor@example.com',
        [],
        [{ name: 'Sam Taylor', emails: ['sam.taylor@example.com'] }]
      )
    ).toEqual({ kind: 'no-cards', name: 'Sam Taylor' });
  });

  it('still reports no one for a name nobody has', () => {
    expect(findPersonOnBoard('Jordan', onBoard, known)).toEqual({
      kind: 'none',
      requested: 'Jordan',
    });
  });

  it('asks for no one when the parameter is blank', () => {
    expect(findPersonOnBoard(' ', onBoard, known)).toBeNull();
  });

  // A card whose DevOps identity lookup failed keeps the name but no email;
  // the roster's email then names someone whose group is on the board.
  it('matches the group on the board when only the roster knows the email', () => {
    const noEmail: BoardPerson[] = [{ name: 'Sam Taylor', emails: [] }];
    expect(findPersonOnBoard('sam.taylor@example.com', noEmail, known)).toEqual({
      kind: 'match',
      name: 'Sam Taylor',
    });
  });

  it('lists the choices when several known people share the part asked for', () => {
    const team: BoardPerson[] = [
      { name: 'Sam Taylor', emails: [] },
      { name: 'Samira Khan', emails: [] },
    ];
    expect(findPersonOnBoard('sam', onBoard, team)).toEqual({
      kind: 'ambiguous',
      requested: 'sam',
      names: ['Sam Taylor', 'Samira Khan'],
    });
  });

  // Without the organisation's people, "no one" is not known yet.
  it.each(['loading', 'error'] as const)(
    'does not report no one while the roster is %s',
    (roster) => {
      expect(findPersonOnBoard('Jordan', onBoard, known, roster)).toEqual({
        kind: 'unchecked',
        requested: 'Jordan',
        roster,
      });
    }
  );

  it('still answers from the board while the roster is not ready', () => {
    expect(findPersonOnBoard('alex', onBoard, known, 'error')).toEqual({
      kind: 'match',
      name: 'Alex Morgan',
    });
    expect(findPersonOnBoard('sam', onBoard, known, 'loading')).toEqual({
      kind: 'no-cards',
      name: 'Sam Taylor',
    });
  });
});

describe('emptyStandup (#751)', () => {
  it('keeps the columns but counts nothing', () => {
    const empty = emptyStandup(board)!;
    expect(empty.columns).toEqual(board.columns);
    expect(empty.projects).toEqual([]);
    expect(empty.summary).toEqual({ columnCounts: { New: 0, Active: 0 }, projectCount: 0 });
  });
});

describe('mergePeople (#751)', () => {
  it('keeps one entry per name, with every email, in first-seen order', () => {
    expect(
      mergePeople([
        { name: 'Alex Morgan', emails: ['alex.morgan@example.com'] },
        { name: 'Sam Taylor', emails: [] },
        { name: 'Alex Morgan', emails: ['alex@example.com', 'alex.morgan@example.com'] },
      ])
    ).toEqual([
      { name: 'Alex Morgan', emails: ['alex.morgan@example.com', 'alex@example.com'] },
      { name: 'Sam Taylor', emails: [] },
    ]);
  });
});
