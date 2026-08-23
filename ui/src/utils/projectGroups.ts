/**
 * Partitioning of an already-ordered sidebar display sequence into per-project
 * groups (the kingdom's lands).
 *
 * Grouping happens *after* chain grouping so a chain is never split across two
 * headers: a chain is one unit of work and is filed under its root's project,
 * even in the rare case where a continuation was started elsewhere.
 */

import type { SidebarItem } from './chains';

export interface ProjectGroup {
  /** Null for conversations that carry no project. */
  projectId: string | null;
  label: string;
  items: SidebarItem[];
  /** Conversations across every item in the group, chains counted per member. */
  count: number;
}

const UNASSIGNED_LABEL = 'Unassigned';

function itemProjectId(item: SidebarItem): string | null {
  const conv = item.kind === 'single'
    ? item.conversation
    : item.members.find((m) => m.id === item.rootId) ?? item.members[0];
  return conv?.project_id ?? null;
}

function itemConversationCount(item: SidebarItem): number {
  return item.kind === 'single' ? 1 : item.members.length;
}

/**
 * Group `items` by project, ordered by label ascending with the unassigned
 * group last. Order *within* a group is the input order, so the list keeps its
 * recency ranking beneath each header.
 */
export function groupSidebarItemsByProject(
  items: readonly SidebarItem[],
  labels: ReadonlyMap<string, string>,
): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();

  for (const item of items) {
    const projectId = itemProjectId(item);
    const key = projectId ?? '\u0000unassigned';
    let group = groups.get(key);
    if (!group) {
      group = {
        projectId,
        label: projectId ? labels.get(projectId) ?? projectId : UNASSIGNED_LABEL,
        items: [],
        count: 0,
      };
      groups.set(key, group);
    }
    group.items.push(item);
    group.count += itemConversationCount(item);
  }

  return [...groups.values()].sort((a, b) => {
    if ((a.projectId === null) !== (b.projectId === null)) {
      return a.projectId === null ? 1 : -1;
    }
    return a.label.localeCompare(b.label);
  });
}
