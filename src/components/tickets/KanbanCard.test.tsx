// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { DndContext } from '@dnd-kit/core';
import type { Ticket, WorkItem } from '@/types';
import KanbanCard from './KanbanCard';

/**
 * The assignee badge on a Kanban card showed initials even when the assignee
 * had a profile photo (#745): the card gave Avatar only the name.
 */

function makeItem(assignee?: WorkItem['assignee']): WorkItem {
  return {
    id: 101,
    title: 'Update the Contoso onboarding guide',
    state: 'Active',
    priority: 2,
    workItemType: 'Task',
    assignee,
  } as unknown as WorkItem;
}

afterEach(cleanup);

describe('KanbanCard assignee avatar (#745)', () => {
  it('shows the assignee profile photo when one is known', () => {
    const { container } = render(
      <KanbanCard
        readOnly
        onItemClick={() => {}}
        item={makeItem({
          id: 'u1',
          displayName: 'Alex Morgan',
          email: 'alex@example.com',
          avatarUrl: '/api/devops/avatar/u1',
        })}
      />
    );
    const img = container.querySelector('img[alt="Alex Morgan"]');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/api/devops/avatar/u1');
  });

  it('falls back to initials when there is no photo', () => {
    const { container, getByText } = render(
      <KanbanCard
        readOnly
        onItemClick={() => {}}
        item={makeItem({ id: 'u2', displayName: 'Sam Taylor', email: 'sam@example.com' })}
      />
    );
    expect(container.querySelector('img[alt="Sam Taylor"]')).toBeNull();
    expect(getByText('ST')).toBeTruthy();
  });

  it('falls back to initials when the photo fails to load', () => {
    const { container, getByText } = render(
      <KanbanCard
        readOnly
        onItemClick={() => {}}
        item={makeItem({
          id: 'u1',
          displayName: 'Alex Morgan',
          email: 'alex@example.com',
          avatarUrl: '/api/devops/avatar/u1',
        })}
      />
    );
    const img = container.querySelector('img[alt="Alex Morgan"]');
    fireEvent.error(img!);
    expect(container.querySelector('img[alt="Alex Morgan"]')).toBeNull();
    expect(getByText('AM')).toBeTruthy();
  });
});

/**
 * A GitHub card on a board with no pop-up is a link to GitHub, and its own
 * label hides what is inside it, so an unknown start must be described to it.
 */
const gitHubTicket = (overrides: Partial<Ticket> = {}): Ticket =>
  ({
    id: -9001,
    title: 'Export fails on large files',
    devOpsState: 'Open',
    priority: 'Normal',
    tags: [],
    source: 'github',
    sourceRef: 'acme/portal#12',
    sourceUrl: 'https://github.com/acme/portal/issues/12',
    devOpsUrl: 'https://github.com/acme/portal/issues/12',
    ...overrides,
  }) as unknown as Ticket;

const describedBy = (element: HTMLElement) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

describe('KanbanCard', () => {
  it('describes an unknown start on the link to GitHub, keeping its name', () => {
    render(
      <DndContext>
        <KanbanCard item={gitHubTicket({ startUnknown: true })} readOnly />
      </DndContext>
    );

    const link = screen.getByRole('link', { name: 'Open acme/portal#12 on GitHub' });
    expect(describedBy(link)).toContain('may not have been started');
  });

  it('describes nothing when the start is known', () => {
    render(
      <DndContext>
        <KanbanCard item={gitHubTicket()} readOnly />
      </DndContext>
    );

    const link = screen.getByRole('link', { name: 'Open acme/portal#12 on GitHub' });
    expect(link.hasAttribute('aria-describedby')).toBe(false);
  });

  it('still opens the pop-up through a button when the board has one', () => {
    render(
      <DndContext>
        <KanbanCard item={gitHubTicket({ startUnknown: true })} readOnly onItemClick={vi.fn()} />
      </DndContext>
    );

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button').textContent).toContain('may not have been started');
  });
});
