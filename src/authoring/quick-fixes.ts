import {
  analyzeLocalSource, type AuthorQuickFix,
  type Diagnostic, type LocalCompileOptions,
} from 'reactive-md/authoring';
import { localQuickFixForDiagnostic } from './language-services';
import type { EditorEdit, EditorLocale } from '../contracts/types';
import { AUTHORING_COPY } from '../localization/source-authoring-copy';
import { isSourceRange } from './source-selection';

export function quickFixLabel(locale:EditorLocale, fix:AuthorQuickFix) {
  return AUTHORING_COPY[locale].fixes[fix.kind] + (fix.text ? ': ' + fix.text.replace(/^,\s*/, '') : '');
}

/** A click is infrequent. Re-check with the public compiler before changing
 * the document rather than trusting an old menu item or a cached diagnostic. */
export function verifiedQuickFix(
  source:string, options:LocalCompileOptions|undefined, diagnostic:Diagnostic, proposed:AuthorQuickFix,
):EditorEdit|undefined {
  if (!isSourceRange(source, diagnostic.range) || !isSourceRange(source, proposed.range)) return;
  // Verification is local; it must not emit a duplicate host diagnostic.
  const current = analyzeLocalSource(source, options?.observer ? { ...options, observer: undefined } : options);
  const issue = current.diagnostics.find(item => item.code === diagnostic.code
    && item.range.start === diagnostic.range.start && item.range.end === diagnostic.range.end);
  if (!issue) return;
  const fix = localQuickFixForDiagnostic(source, current, issue);
  if (!fix || proposed.kind !== fix.kind || proposed.text !== fix.text
    || proposed.range.start !== fix.range.start || proposed.range.end !== fix.range.end) return;
  const {range,text} = fix;
  const end = range.start + text.length;
  return {
    value: source.slice(0, range.start) + text + source.slice(range.end),
    selection: {start:end,end},
  };
}
