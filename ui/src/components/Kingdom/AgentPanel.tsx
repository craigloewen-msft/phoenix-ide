import type { CityAgent } from './useCityAgents';

interface AgentPanelProps {
  agent: CityAgent;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onOpenConversation: (slug: string) => void;
}

/**
 * What one agent is doing, in files.
 *
 * Lists only files the worktree reports as changed. There is no "planned"
 * section: Phoenix does not store an agent's intent, and a panel that inferred
 * one would present a guess in the same list as a fact (ADR-037).
 */
export function AgentPanel({
  agent, onClose, onOpenFile, onOpenConversation,
}: AgentPanelProps) {
  const { changedPaths } = agent;

  return (
    <aside className="city-panel" aria-label={`${agent.title} details`}>
      <header className="city-panel__head">
        <div className="city-panel__title">
          <button
            type="button"
            className="city-panel__name"
            onClick={() => onOpenConversation(agent.conversationSlug)}
            title="Open this conversation"
          >
            {agent.title}
          </button>
          <span
            className={`city-panel__state${agent.working ? ' city-panel__state--working' : ''}`}
          >
            {agent.stateLabel}
          </span>
        </div>
        <button
          type="button"
          className="kingdom__btn"
          onClick={onClose}
          aria-label="Close agent details"
        >
          ×
        </button>
      </header>

      <div className="city-panel__section">
        <h4 className="city-panel__heading">
          Changed
          <span className="city-panel__badge">{changedPaths.length}</span>
        </h4>

        {changedPaths.length === 0 ? (
          <p className="city-panel__empty">
            {agent.working
              ? 'No files changed yet.'
              : 'This agent has not changed any files.'}
          </p>
        ) : (
          <ul className="city-panel__files">
            {changedPaths.map((path) => (
              <li key={path}>
                <button
                  type="button"
                  className="city-panel__file"
                  onClick={() => onOpenFile(path)}
                  title={path}
                >
                  <span className="city-panel__file-dir">
                    {path.includes('/') ? `${path.slice(0, path.lastIndexOf('/'))}/` : ''}
                  </span>
                  <span className="city-panel__file-name">
                    {path.slice(path.lastIndexOf('/') + 1)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
