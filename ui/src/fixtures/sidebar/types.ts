import type { Conversation, Project } from '../../api';

export type SidebarScenarioId =
  | 'expanded-all-active'
  | 'expanded-archived'
  | 'expanded-light'
  | 'collapsed-overflow';

export interface SidebarScenario {
  id: SidebarScenarioId;
  theme: 'dark' | 'light';
  collapsed: boolean;
  activeSlug: string | null;
}

export interface SidebarFixtureData {
  projects: Project[];
  conversations: Conversation[];
  archivedConversations: Conversation[];
}
