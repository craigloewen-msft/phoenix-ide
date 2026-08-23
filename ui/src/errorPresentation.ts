import type { ErrorKind } from './generated/ErrorKind';
import type { ErrorPresentation } from './generated/ErrorPresentation';
export type { ErrorPresentation } from './generated/ErrorPresentation';

export function getErrorPresentation(errorKind?: ErrorKind): ErrorPresentation | undefined {
  if (!errorKind) return undefined;
  switch (errorKind) {
    case 'auth':
      return { kind: errorKind, can_auto_retry: false, can_user_resume: true };
    // invalid_response: the provider returned bytes we couldn't parse — a
    // server/transport fault, retryable and resumable like server_error.
    case 'rate_limit':
    case 'network':
    case 'server_error':
    case 'invalid_response':
    case 'timed_out':
      return { kind: errorKind, can_auto_retry: true, can_user_resume: true };
    // usage_limit_reached: a quota window resets on a clock boundary, so the
    // user can resume once it clears — user-resumable, never auto-retried.
    // invalid_request / content_filter / cancelled: never auto-retried, but the
    // conversation's error state accepts a new user message server-side, so the
    // resume affordances must be offered. Mirrors ErrorKind::user_resume_policy
    // in crates/phoenix-core/src/domain/db_schema.rs.
    case 'server_overloaded':
    case 'usage_limit_reached':
    case 'invalid_request':
    case 'content_filter':
    case 'cancelled':
      return { kind: errorKind, can_auto_retry: false, can_user_resume: true };
    case 'sub_agent_error':
    case 'context_exhausted':
    case 'turn_limit_exhausted':
      return { kind: errorKind, can_auto_retry: false, can_user_resume: false };
    default:
      errorKind satisfies never;
      return undefined;
  }
}
