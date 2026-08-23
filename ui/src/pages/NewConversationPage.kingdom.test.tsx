import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NewConversationPage } from './NewConversationPage';
import { ConversationProvider } from '../conversation';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    listModels: vi.fn(),
    getEnv: vi.fn(),
    getProjects: vi.fn(),
    getKingdomRoot: vi.fn(),
    getLandCity: vi.fn(),
    validateCwd: vi.fn(),
    listDirectory: vi.fn(),
    listConversations: vi.fn(),
    listArchivedConversations: vi.fn(),
  },
}));

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return { ...actual, api: apiMock };
});

vi.mock('../cache', () => ({
  cacheDB: {
    getAllConversations: vi.fn().mockResolvedValue([]),
    syncConversations: vi.fn().mockResolvedValue(undefined),
    putConversation: vi.fn().mockResolvedValue(undefined),
  },
}));

/**
 * The kingdom is the page background with the composer floating over it
 * (REQ-KGD-005).
 *
 * What this pins is the structure the interactivity rests on: the map lives
 * outside the composer's scroll container, and choosing a land there still
 * drives the composer. The pointer-transparency that keeps the map clickable
 * *around* the card is CSS, which JSDOM does not evaluate -- that half is
 * verified by looking at the page.
 */
describe('NewConversationPage — the kingdom is the ground', () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.listModels.mockResolvedValue({
      models: [{ id: 'claude-3-5-sonnet' }],
      default: 'claude-3-5-sonnet',
      llm_configured: true,
    });
    apiMock.getEnv.mockResolvedValue({ home_dir: '/home/user' });
    apiMock.validateCwd.mockResolvedValue({ valid: true });
    apiMock.listDirectory.mockResolvedValue({ entries: [] });
    apiMock.listConversations.mockResolvedValue([]);
    apiMock.listArchivedConversations.mockResolvedValue([]);
    const alpha = {
      id: 'proj-a',
      canonical_path: '/home/user/alpha',
      main_ref: 'main',
      created_at: '2024-01-01T00:00:00Z',
      conversation_count: 1,
    };
    apiMock.getProjects.mockResolvedValue([alpha]);
    apiMock.getKingdomRoot.mockResolvedValue({
      path: '/home/user',
      exists: true,
      projects: [alpha],
      outside: [],
    });
    apiMock.getLandCity.mockResolvedValue({ kind: 'surveyed', entries: [] });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('sets the composer directory when a land is entered on the background map', async () => {
    const { container, findByLabelText } = render(
      <MemoryRouter>
        <ConversationProvider>
          <NewConversationPage />
        </ConversationProvider>
      </MemoryRouter>,
    );

    // The map is behind the composer, not inside it.
    const background = await findByLabelText('Your kingdom');
    expect(background.classList.contains('new-conv-kingdom-bg')).toBe(true);
    expect(background.closest('.new-conv-main')).toBeNull();

    const land = await waitFor(() => {
      const el = container.querySelector('.kingdom-land');
      if (!el) throw new Error('land not drawn yet');
      return el;
    });

    fireEvent.click(land);

    await waitFor(() => {
      expect(localStorage.getItem('phoenix-last-cwd')).toBe('/home/user/alpha');
    });
  });

  /**
   * Entering a land surveys it. Pinned because the city read is what the whole
   * surface draws, and it is keyed on the land's path rather than its id -- a
   * mismatch there yields an empty city rather than an error.
   */
  it('surveys the entered land for its files', async () => {
    const { container } = render(
      <MemoryRouter>
        <ConversationProvider>
          <NewConversationPage />
        </ConversationProvider>
      </MemoryRouter>,
    );

    const land = await waitFor(() => {
      const el = container.querySelector('.kingdom-land');
      if (!el) throw new Error('land not drawn yet');
      return el;
    });

    fireEvent.click(land);

    await waitFor(() => {
      expect(apiMock.getLandCity).toHaveBeenCalledWith(
        '/home/user/alpha',
        expect.anything(),
      );
    });
  });
});
