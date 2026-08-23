import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import type { Project, TaskEntry } from '../../api';
import { KINGDOM_HIGHLIGHT_EVENT, type KingdomHighlight } from './kingdomHighlight';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getKingdomRoot: vi.fn(),
    listProjectTasks: vi.fn(),
  },
}));

vi.mock('../../api', async () => {
  const actual = await vi.importActual<typeof import('../../api')>('../../api');
  return { ...actual, api: apiMock };
});

import { KingdomSidebarTree } from './KingdomSidebarTree';

const project = (id: string, path: string): Project => ({
  id,
  canonical_path: path,
  main_ref: 'main',
  created_at: '2024-01-01T00:00:00Z',
  conversation_count: 1,
});

const task = (id: string, slug: string, status: string): TaskEntry => ({
  id,
  slug,
  status,
  priority: 'p1',
  title: slug,
  path: `tasks/${id}-p1-${status}--${slug}.md`,
} as TaskEntry);

describe('KingdomSidebarTree', () => {
  beforeEach(() => {
    apiMock.getKingdomRoot.mockResolvedValue({
      path: '/home/user',
      exists: true,
      projects: [
        project('proj-a', '/home/user/alpha'),
        project('proj-b', '/home/user/beta'),
      ],
      outside: [],
    });
    // Both lands hold a task numbered 42: task ids are unique only within a
    // land, which is the collision REQ-KGD-003 exists for.
    apiMock.listProjectTasks.mockImplementation(async (cwd: string) =>
      cwd === '/home/user/alpha'
        ? { tasks: [task('42', 'alpha-work', 'in-progress'), task('7', 'alpha-done', 'done')] }
        : { tasks: [task('42', 'beta-work', 'in-progress')] },
    );
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('groups active houses under their land and leaves settled work to the map', async () => {
    const { getByRole, queryByRole } = render(
      <KingdomSidebarTree
        conversations={[]}
        activeProjectId={null}
        onSelectLand={vi.fn()}
        onOpenConversation={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /alpha 0/ })).not.toBeNull();
    });
    expect(getByRole('button', { name: /alpha-work/ })).not.toBeNull();
    expect(getByRole('button', { name: /beta-work/ })).not.toBeNull();
    expect(queryByRole('button', { name: /alpha-done/ })).toBeNull();
  });

  it('highlights only the hovered house, not the same-numbered house in another land', async () => {
    const seen: KingdomHighlight[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent<KingdomHighlight>).detail);
    window.addEventListener(KINGDOM_HIGHLIGHT_EVENT, listener);

    const { getByRole } = render(
      <KingdomSidebarTree
        conversations={[]}
        activeProjectId={null}
        onSelectLand={vi.fn()}
        onOpenConversation={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /beta-work/ })).not.toBeNull();
    });
    fireEvent.mouseEnter(getByRole('button', { name: /beta-work/ }));
    window.removeEventListener(KINGDOM_HIGHLIGHT_EVENT, listener);

    expect(seen.at(-1)).toEqual({
      kind: 'house',
      // Keyed on the task's file path, not its id: both lands hold a task
      // numbered 42, and the point of this test is that only beta's lights up.
      houseUid: 'proj-b:tasks/42-p1-in-progress--beta-work.md',
      projectId: 'proj-b',
    });
  });
});
