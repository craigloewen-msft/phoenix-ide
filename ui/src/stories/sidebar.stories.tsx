import type { Story } from '@ladle/react';
import { SidebarFixture, sidebarScenarios } from '../fixtures/sidebar';
import type { SidebarScenarioId } from '../fixtures/sidebar';

const storyFor = (id: SidebarScenarioId): Story => {
  const scenario = sidebarScenarios.find((item) => item.id === id);
  if (!scenario) throw new Error(`Unknown sidebar scenario: ${id}`);
  return function SidebarStory() {
    return <SidebarFixture scenario={scenario} />;
  };
};

export const ExpandedAllActive = storyFor('expanded-all-active');
ExpandedAllActive.storyName = 'expanded-all-active';

export const ExpandedArchived = storyFor('expanded-archived');
ExpandedArchived.storyName = 'expanded-archived';

export const ExpandedLight = storyFor('expanded-light');
ExpandedLight.storyName = 'expanded-light';

export const CollapsedOverflow = storyFor('collapsed-overflow');
CollapsedOverflow.storyName = 'collapsed-overflow';
