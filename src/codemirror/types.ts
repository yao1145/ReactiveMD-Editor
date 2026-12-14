import type {ReactiveMarkdownEditorProps,EditorSelection,EditorViewMode} from '../contracts/types';
import type {MobileEditorProps} from '../mobile/types';
import type {AuthorAnalysis,Diagnostic,SourceRange} from 'reactive-md';
import type {LocalObserver} from 'reactive-md/observability';
import type {SourceChange} from './source-coordinates';

export interface EditorTransaction {
  previousSource:string;
  revision:number;
  baseRevision:number;
  source:string;
  changes:readonly SourceChange[];
  selection:EditorSelection;
  composing:boolean;
}
export interface EditorAuthorAnalysis {
  source:string;
  optionsKey:string;
  analysis:AuthorAnalysis;
  /** Echo the active editor's documentKey and sourceRevision from dispatch time. */
  documentKey?:string|number;
  revision?:number;
}
export interface ReactiveMarkdownCodeEditorProps extends ReactiveMarkdownEditorProps, MobileEditorProps {
  /** Undefined uses a private Worker. Null means the host's analysis is pending. */
  analysis?:EditorAuthorAnalysis|null;
  /** Host generation for shared analysis. Increase on every edit, undo and document switch. */
  sourceRevision?:number;
  onTransaction?(transaction:EditorTransaction):void;
  /** Private analysis prefers V3/Wasm; v2 forces JS. A custom Worker factory takes precedence. */
  analysisBackend?: 'v2' | 'v3';
  /** Optional compile worker factory for CSP-sensitive hosts. */
  createAnalysisWorker?:()=>Worker;
  /** Receives structured compile diagnostics and Worker trace events. */
  observer?: LocalObserver;
}
export interface ReactiveMarkdownCodeEditorHandle {
  focus(selection?:EditorSelection):void;
  selectRange(range:SourceRange):void;
  getSelection():EditorSelection;
  getSource():string;
  getEditorElement():HTMLElement|null;
  getVisibleRanges():readonly SourceRange[];
  insertText(text:string):void;
  undo():void;
  redo():void;
}
export type {EditorSelection,EditorViewMode,Diagnostic};
