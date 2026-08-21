/**
 * A mounted review-notes environment for component tests: the app-wide store
 * plus one active conversation scope.
 *
 * Production splits these deliberately — `ReviewNotesProvider` owns the piles
 * above the router, `ReviewNotesScope` declares which conversation's pile is
 * active — so that navigation cannot destroy pending notes. A component test
 * renders one viewer in isolation and wants both, so it composes them here
 * rather than restating the nesting in every file.
 *
 * Tests that assert on the split itself (piles surviving a scope change, scope
 * isolation) use the two components directly.
 */
import type { ReactNode } from 'react';
import { ReviewNotesProvider, ReviewNotesScope } from '../ReviewNotesContext';

export function ReviewNotesHarness({
  children,
  scopeKey = 'test-conversation',
}: {
  children: ReactNode;
  scopeKey?: string;
}) {
  return (
    <ReviewNotesProvider>
      <ReviewNotesScope scopeKey={scopeKey}>{children}</ReviewNotesScope>
    </ReviewNotesProvider>
  );
}
