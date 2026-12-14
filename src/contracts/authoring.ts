/** The engine owns authoring data; the editor supplies its presentation. */
import type { AuthorCompletion as LegacyCompletion } from 'reactive-md/authoring';
export type { AuthorToken, AuthorBinding, AuthorAnalysis } from 'reactive-md/authoring';

// Keep emitted editor types consumable with a 0.11.x engine that does not
// name function completions. Older JS peers ignore the extra options argument.
export type AuthorCompletion = (LegacyCompletion | (Omit<LegacyCompletion, 'kind'> & {
  kind: 'function';
})) & { cursorOffset?: number };
