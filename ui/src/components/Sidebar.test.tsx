import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Conversation, Project } from '../api';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    codexLoginPreflight: vi.fn(),
    deploymentInfo: vi.fn(),
    getProjects: vi.fn(),
    getKingdomRoot: vi.fn(),
    listProjectTasks: vi.fn(),
    getLocalServices: vi.fn(),
    archiveConversation: vi.fn(),
    archiveChain: vi.fn(),
    getChain: vi.fn(),
    deleteChain: vi.fn(),
    deleteConversation: vi.fn(),
    renameConversation: vi.fn(),
  },
}));

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return {
    ...actual,
    api: apiMock,
  };
});

vi.mock('../modelsPoller', () => ({
  subscribeModels: vi.fn(() => () => {}),
  refreshModels: vi.fn(),
}));

import { Sidebar } from './Sidebar';

const makeConv = (id: string, slug: string, overrides: Partial<Conversation> = {}): Conversation => ({
  id,
  slug,
  model: 'claude-3-5-sonnet',
  cwd: '/home/user/project',
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  message_count: 5,
  project_id: 'proj-1',
  conv_mode_label: 'EXPLORE',
  browser_session_active: false,
  terminal_uses_tmux: false,
  work_scope_key: `conversation:${id}`,
  ...overrides,
});

const makeProject = (id: string, path: string): Project => ({
  id,
  canonical_path: path,
  main_ref: 'main',
  created_at: '2024-01-01T00:00:00Z',
  conversation_count: 1,
});

describe('Sidebar — grouped task list', () => {
  let originalScrollDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    localStorage.clear();
    originalScrollDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
    apiMock.codexLoginPreflight.mockResolvedValue({
      configured: false,
      account_id: null,
      auth_path: null,
    });
    apiMock.deploymentInfo.mockResolvedValue({ local_access: true });
    apiMock.getLocalServices.mockResolvedValue({ services: [] });
    apiMock.listProjectTasks.mockResolvedValue({ tasks: [] });
    apiMock.getProjects.mockResolvedValue([
      makeProject('proj-1', '/home/user/one'),
      makeProject('proj-2', '/home/user/two'),
    ]);
    apiMock.getKingdomRoot.mockResolvedValue({
      path: '/home/user',
      exists: true,
      projects: [
        makeProject('proj-1', '/home/user/one'),
        makeProject('proj-2', '/home/user/two'),
      ],
      outside: [],
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    if (originalScrollDescriptor) {
      Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollDescriptor);
    } else {
      delete (Element.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('lists every project group with no scoping applied', async () => {
    const conversations = [
      makeConv('one-a', 'one-a', { project_id: 'proj-1', cwd: '/home/user/one' }),
      makeConv('one-b', 'one-b', { project_id: 'proj-1', cwd: '/home/user/one' }),
      makeConv('two-a', 'two-a', { project_id: 'proj-2', cwd: '/home/user/two' }),
    ];

    const { container, getByRole } = render(
      <MemoryRouter initialEntries={['/c/two-a']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={conversations}
          archivedConversations={[]}
          activeSlug="two-a"
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /^one 2$/ })).not.toBeNull();
    });
    expect(getByRole('button', { name: /^two 1$/ })).not.toBeNull();
    for (const id of ['one-a', 'one-b', 'two-a']) {
      expect(container.querySelector(`[data-id="${id}"]`)).not.toBeNull();
    }
    expect(container.querySelector('[data-id="two-a"]')!.classList.contains('active')).toBe(true);
  });

  it('collapses a project group without touching the others', async () => {
    const conversations = [
      makeConv('one-a', 'one-a', { project_id: 'proj-1', cwd: '/home/user/one' }),
      makeConv('two-a', 'two-a', { project_id: 'proj-2', cwd: '/home/user/two' }),
    ];

    const { container, getByRole } = render(
      <MemoryRouter initialEntries={['/']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={conversations}
          archivedConversations={[]}
          activeSlug={null}
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /^one 1$/ })).not.toBeNull();
    });
    fireEvent.click(getByRole('button', { name: /^one 1$/ }));

    expect(container.querySelector('[data-id="one-a"]')).toBeNull();
    expect(container.querySelector('[data-id="two-a"]')).not.toBeNull();
  });

  it('shows the archived list when the active conversation is archived', async () => {
    const archived = makeConv('archived-id', 'archived-active', {
      archived: true,
      project_id: 'proj-1',
    });

    const { container, getByRole } = render(
      <MemoryRouter initialEntries={['/c/archived-active']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={[]}
          archivedConversations={[archived]}
          activeSlug="archived-active"
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-id="archived-id"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-id="archived-id"]')!.classList.contains('active')).toBe(true);
    const archivedTab = getByRole('button', { name: /Archived 1/ });
    expect(archivedTab.getAttribute('aria-pressed')).toBe('true');
  });

  it('counts and groups every project in both lifecycle tabs', async () => {
    const conversations = [
      makeConv('one-active-a', 'one-active-a', { project_id: 'proj-1', cwd: '/home/user/one' }),
      makeConv('one-active-b', 'one-active-b', { project_id: 'proj-1', cwd: '/home/user/one' }),
      makeConv('two-active', 'two-active', { project_id: 'proj-2', cwd: '/home/user/two' }),
    ];
    const archived = [
      makeConv('one-archived', 'one-archived', { archived: true, project_id: 'proj-1', cwd: '/home/user/one' }),
      makeConv('two-archived-a', 'two-archived-a', { archived: true, project_id: 'proj-2', cwd: '/home/user/two' }),
      makeConv('two-archived-b', 'two-archived-b', { archived: true, project_id: 'proj-2', cwd: '/home/user/two' }),
    ];

    const { container, getByRole } = render(
      <MemoryRouter initialEntries={['/']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={conversations}
          archivedConversations={archived}
          activeSlug={null}
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /Active 3/ })).not.toBeNull();
    });
    expect(getByRole('button', { name: /Archived 3/ })).not.toBeNull();

    fireEvent.click(getByRole('button', { name: /Archived 3/ }));

    // Archiving is a lifecycle filter, not a project one: both lands' archived
    // work is listed, still grouped.
    await waitFor(() => {
      expect(container.querySelector('[data-id="one-archived"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-id="two-archived-a"]')).not.toBeNull();
    expect(getByRole('button', { name: /^one 1$/ })).not.toBeNull();
    expect(getByRole('button', { name: /^two 2$/ })).not.toBeNull();
  });

  it('names the lifecycle in the empty state', async () => {
    const { getByRole, getByText } = render(
      <MemoryRouter initialEntries={['/']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={[makeConv('one-active', 'one-active', { project_id: 'proj-1' })]}
          archivedConversations={[]}
          activeSlug={null}
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /Archived 0/ })).not.toBeNull();
    });
    fireEvent.click(getByRole('button', { name: /Archived 0/ }));
    expect(getByText('No archived conversations')).not.toBeNull();
  });

  it('limits collapsed sidebar dots and exposes an overflow marker', async () => {
    const conversations = Array.from({ length: 12 }, (_, index) =>
      makeConv(`conv-${index}`, `conv-${index}`, { project_id: index % 2 === 0 ? 'proj-1' : 'proj-2' }),
    );
    const onToggle = vi.fn();

    const { container, getByRole } = render(
      <MemoryRouter initialEntries={['/c/conv-11']}>
        <Sidebar
          collapsed
          onToggle={onToggle}
          conversations={conversations}
          archivedConversations={[]}
          activeSlug="conv-11"
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(apiMock.getProjects).toHaveBeenCalled();
    });

    expect(container.querySelectorAll('.sidebar-dot-btn')).toHaveLength(9);
    expect(container.querySelector('[title="conv-11"]')).not.toBeNull();

    fireEvent.click(getByRole('button', { name: /3 more conversations/ }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('labels the global nav entry as Coordinator', async () => {
    const conversations = [makeConv('active-id', 'active-project-one')];

    const { getAllByLabelText, queryByLabelText } = render(
      <MemoryRouter initialEntries={['/c/active-project-one']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={conversations}
          archivedConversations={[]}
          activeSlug="active-project-one"
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getAllByLabelText('Coordinator').length).toBeGreaterThan(0);
    });
    expect(queryByLabelText('Global Recall')).toBeNull();
  });

  it('uses human project labels from canonical paths and replaces generated leaves with repository names', async () => {
    apiMock.getProjects.mockResolvedValue([
      makeProject('proj-human', '/Users/scott/phoenix-ide'),
      makeProject('proj-generated', '/repo/.phoenix/worktrees/9d1b4cc93b7845228e4fdbe566761f44'),
    ]);
    apiMock.getKingdomRoot.mockResolvedValue({
      path: '/Users/scott',
      exists: true,
      projects: [
        makeProject('proj-human', '/Users/scott/phoenix-ide'),
        makeProject('proj-generated', '/repo/.phoenix/worktrees/9d1b4cc93b7845228e4fdbe566761f44'),
      ],
      outside: [],
    });

    const { getByRole, queryByRole } = render(
      <MemoryRouter initialEntries={['/']}>
        <Sidebar
          collapsed={false}
          onToggle={vi.fn()}
          conversations={[
            makeConv('c1', 'c1', { project_id: 'proj-human' }),
            makeConv('c2', 'c2', { project_id: 'proj-generated' }),
          ]}
          archivedConversations={[]}
          activeSlug={null}
          onConversationCreated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getByRole('button', { name: /phoenix-ide 1/i })).not.toBeNull();
    });
    expect(queryByRole('button', { name: /^9d1b4cc93b7845228e4fdbe566761f44 1$/i })).toBeNull();
    expect(getByRole('button', { name: /^repo 1$/i })).not.toBeNull();
  });
});
