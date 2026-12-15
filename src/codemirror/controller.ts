import {Annotation,Compartment,EditorSelection,EditorState,StateEffect,StateField,Transaction,type Extension} from '@codemirror/state';
import {Decoration,EditorView,ViewPlugin,keymap,lineNumbers,drawSelection,highlightActiveLine,highlightActiveLineGutter,placeholder,type DecorationSet,type ViewUpdate} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap,invertedEffects,isolateHistory,undo,redo,undoDepth,redoDepth,indentWithTab} from '@codemirror/commands';
import {foldKeymap, foldService, syntaxHighlighting} from '@codemirror/language';
import {sourceHighlightStyle} from './highlighting';
import {markdown} from '@codemirror/lang-markdown';
import {searchKeymap} from '@codemirror/search';
import {diagnosticCount,lintGutter,setDiagnostics,setDiagnosticsEffect} from '@codemirror/lint';
import {closeCompletion} from '@codemirror/autocomplete';
import type {AuthorAnalysis,Diagnostic,LocalCompileOptions} from 'reactive-md';
import {localQuickFixForDiagnostic} from '../authoring/language-services';
import {quickFixLabel,verifiedQuickFix} from '../authoring/quick-fixes';
import type {EditorSurface} from '../contracts/surface';
import type {EditorEdit,EditorLocale,EditorSelection as SourceSelection} from '../contracts/types';
import {AUTHORING_COPY} from '../localization/source-authoring-copy';
import {isSourceRange,SourceCoordinates,type SourceChange} from './source-coordinates';
import {createSourceAssistance} from './source-assistance';
import type {EditorTransaction} from './types';

const rawSource=StateEffect.define<string>();
const analysisChanged=StateEffect.define<null>();
const programmatic=Annotation.define<boolean>();
export interface ControllerOptions {
  value:string;readOnly:boolean;disabled:boolean;label:string;locale:EditorLocale;placeholder?:string;id?:string;
  authoring?:boolean;compileOptions?:LocalCompileOptions;authoringOptionsKey?:string;
  documentKey?:string|number;sourceRevision?:number;
  onChange(value:string,transaction:EditorTransaction):void;
  onUpdate():void;
}
function difference(before:string,after:string):SourceChange[]{
  let from=0,to=before.length,end=after.length;
  while(from<to&&from<end&&before[from]===after[from])from++;
  while(to>from&&end>from&&before[to-1]===after[end-1]){to--;end--;}
  return from===to&&from===end?[]:[{from,to,insert:after.slice(from,end)}];
}
// A single splice is treated as an edit unless it replaces most of both
// documents, which marks a different document sent under the same key.
function related(before:string,after:string,change:SourceChange):boolean{
  return change.to-change.from<=before.length/2||change.insert.length<=after.length/2;
}
// While a newer analysis is pending, the previous marks are kept only away
// from this transaction's edits: stale ranges must not drift over untouched
// text or colour newly typed text with a neighbouring token's class.
function retainUnchanged(decorations:DecorationSet,update:ViewUpdate):DecorationSet{
  const changed:{from:number;to:number}[]=[];
  update.changes.iterChangedRanges((fromA,toA)=>changed.push({from:fromA,to:toA}));
  if(!changed.length)return decorations;
  return decorations.update({
    filter:(from,to)=>!changed.some(range=>range.from===range.to
      ?from<range.from&&range.from<to
      :from<range.to&&range.from<to),
  }).map(update.changes);
}

/** Owns one EditorView. React configures it; CodeMirror owns its content DOM. */
export class CodeEditorController {
  readonly view:EditorView;
  readonly surface:EditorSurface;
  private options:ControllerOptions;
  private seed:SourceCoordinates;
  private revision=0;
  private optionsRevision=0;
  private disposed=false;
  private suppressed=false;
  private composingSession=false;
  private pendingExternal:{value:string;reset:boolean}|null=null;
  private escapeTab=false;
  private revealTarget:number|null=null;
  private listeners=new Set<()=>void>();
  private readonly configuration=new Compartment();
  private analysis:{model:SourceCoordinates;value:AuthorAnalysis}|null=null;
  private pendingAnalysis:{value:AuthorAnalysis|null;model:SourceCoordinates;diagnostics:readonly Diagnostic[]}|null=null;
  private analysisTimer:ReturnType<typeof setTimeout>|null=null;
  private readonly coordinates:StateField<SourceCoordinates>;
  private assistance:ReturnType<typeof createSourceAssistance>|null;
  constructor(parent:HTMLElement,options:ControllerOptions){
    this.options=options;this.seed=new SourceCoordinates(options.value);
    this.coordinates=StateField.define<SourceCoordinates>({
      create:()=>this.seed,
      update:(previous,tr)=>{
        const replacements=tr.effects.filter(effect=>effect.is(rawSource));
        if(replacements.length){
          const text=tr.newDoc.toString();
          for(let i=replacements.length-1;i>=0;i--){
            const candidate=new SourceCoordinates(replacements[i].value as string,previous.preferredLineBreak);
            if(candidate.text===text)return candidate;
          }
        }
        if(!tr.docChanged)return previous;
        const changes:SourceChange[]=[];
        tr.changes.iterChanges((from,to,_fromB,_toB,insert)=>changes.push({from,to,insert:insert.toString()}));
        return new SourceCoordinates(previous.apply(changes).source,previous.preferredLineBreak);
      },
    });
    this.assistance=this.createAssistance();
    const controller=this;
    const visibleAnalysis=ViewPlugin.fromClass(class{
      decorations:DecorationSet;
      constructor(view:EditorView){this.decorations=controller.decorations(view)??Decoration.none;}
      update(update:ViewUpdate){
        if(update.docChanged||update.viewportChanged||update.transactions.some(tr=>tr.effects.some(e=>e.is(analysisChanged)))){
          const next=controller.decorations(update.view);
          if(next)this.decorations=next;
          else if(update.docChanged)this.decorations=retainUnchanged(this.decorations,update);
        }
      }
    },{decorations:value=>value.decorations});
    this.extensions=[
      this.coordinates,
      lineNumbers(),drawSelection(),highlightActiveLine(),highlightActiveLineGutter(),
      EditorView.editorAttributes.of(view=>({'data-selection-active':String(view.state.selection.ranges.some(range=>!range.empty))})),
      EditorView.scrollHandler.of((_view,range)=>{
        if(this.revealTarget===null)return false;
        const target=this.revealTarget;this.revealTarget=null;
        if(range.head!==target)return false;
        // The focus request measures and scrolls this editor separately.
        // Suppress the default scrolling of the host page and other ancestors.
        return true;
      }),
      history({minDepth:120,newGroupDelay:700}),
      invertedEffects.of(tr=>{
        if(!tr.docChanged&&!tr.effects.some(e=>e.is(rawSource)))return [];
        const previous=tr.startState.field(this.coordinates),next=tr.state.field(this.coordinates);
        const inverse:SourceChange[]=[];
        tr.changes.invert(tr.startState.doc).iterChanges((from,to,_a,_b,insert)=>inverse.push({from,to,insert:insert.toString()}));
        // Native CM history already stores text changes. Retain a raw snapshot
        // only when undo would otherwise lose a noncanonical line ending.
        return next.apply(inverse).source===previous.source?[]:[rawSource.of(previous.source)];
      }),
      EditorState.transactionExtender.of(tr=>tr.docChanged?{effects:setDiagnosticsEffect.of([])}:null),
      keymap.of([{key:'Mod-Shift-z',run:redo,preventDefault:true},
        {key:'Mod-k Mod-i',run:view=>this.assistance?.showHelp(view)??false},
        {key:'Escape',run:view=>{
          if(this.assistance?.dismissHelp(view))return true;
          if(view.dom.querySelector('.cm-search')||!view.dom.closest('.reactive-md-editor')?.querySelector('.editor-toolbar [tabindex="0"]:not(:disabled)'))return false;
          this.escapeTab=true;return true;
        }},
        {key:'Tab',run:view=>{
          if(!this.escapeTab)return !this.composing&&(this.assistance?.accept(view)??false);
          this.escapeTab=false;view.setTabFocusMode(false);
          const target=view.dom.closest('.reactive-md-editor')?.querySelector<HTMLButtonElement>('.editor-toolbar [tabindex="0"]:not(:disabled)');
          if(!target)return false;target.focus({preventScroll:true});return true;
        }},indentWithTab,...defaultKeymap,...historyKeymap,...searchKeymap,...foldKeymap]),
      markdown(),syntaxHighlighting(sourceHighlightStyle),EditorView.lineWrapping,lintGutter(),visibleAnalysis,
      foldService.of((state, start, end) => {
        const model = state.field(this.coordinates);
        const analysis = this.analysis;
        if (!this.options.authoring || analysis?.model !== model) return null;
        const macro = analysis.value.macros?.find(item => {
          const from = model.toView(item.bodyRange.start);
          return from >= start && from <= end;
        });
        if (!macro) return null;
        const from = model.toView(macro.bodyRange.start);
        const to = model.toView(macro.bodyRange.end);
        return state.doc.lineAt(from).number < state.doc.lineAt(to).number ? {from, to} : null;
      }),
      EditorView.updateListener.of(update=>this.updated(update)),
      EditorView.domEventHandlers({keydown:event=>{if(event.key!=='Escape'&&event.key!=='Tab')this.escapeTab=false;return false;},focus:()=>{this.emit();return false;},blur:()=>{this.escapeTab=false;this.emit();return false;},compositionstart:()=>{this.composingSession=true;this.escapeTab=false;this.assistance?.cancel();this.emit();return false;},compositionend:()=>{
        // The view may flush pending DOM changes in its own microtask, so apply
        // the deferred host value after it has settled the document.
        this.composingSession=false;
        queueMicrotask(()=>this.settleComposition());
        if(this.analysisTimer!==null)clearTimeout(this.analysisTimer);
        this.analysisTimer=setTimeout(()=>{
          this.analysisTimer=null;
          if(this.disposed)return;
          const pending=this.pendingAnalysis;
          this.pendingAnalysis=null;
          if(pending&&pending.model===this.model)this.setAnalysis(pending.value,pending.model.source,pending.diagnostics);
        },0);
        return false;
      }}),
      EditorView.theme({
        '&':{height:'100%',backgroundColor:'var(--code-bg)',color:'var(--code-ink)'},
        '.cm-scroller':{fontFamily:'var(--font-mono, ui-monospace, monospace)',lineHeight:'var(--leading-normal, 1.6)',overflow:'auto'},
        '.cm-content':{padding:'12px 0',minHeight:'100%'},
        '.cm-line':{padding:'0 14px'},'.cm-gutters':{backgroundColor:'var(--code-bg-deep)',color:'var(--code-muted)',border:'none'},
        '.cm-lineNumbers .cm-gutterElement':{padding:'0 1px 0 2px',minWidth:'14px'},
        '.cm-activeLine':{backgroundColor:'var(--surface-hover)'},'.cm-activeLineGutter':{backgroundColor:'var(--surface-active)'},
        '&[data-selection-active=true] .cm-activeLine':{backgroundColor:'transparent'},
        '.cm-cursor':{borderLeftColor:'var(--ink)'},'&.cm-focused':{outline:'none'},
        '.cm-panels, .cm-tooltip':{backgroundColor:'var(--surface)',color:'var(--ink)',borderColor:'var(--line)'},
        '.cm-textfield, .cm-button':{background:'var(--surface)',color:'var(--ink)',borderColor:'var(--line)'},
      }),
    ];
    // CodeMirror reads the selection, styles and font state as it starts.
    // Build its subtree off the live grid, then mount it once before the
    // first scheduled measure. Keep the host's style and selection root.
    const tree=parent.getRootNode();
    const root=tree.nodeType===11&&'host' in tree?tree as ShadowRoot:parent.ownerDocument;
    this.view=new EditorView({root,state:this.createState()});
    parent.appendChild(this.view.dom);
    this.surface={
      read:()=>({value:this.model.source,selection:this.selection()}),element:()=>this.disposed?null:this.view.contentDOM,
      subscribe:listener=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};},
      listenKeyDown:listener=>{this.view.contentDOM.addEventListener('keydown',listener,true);return()=>this.view.contentDOM.removeEventListener('keydown',listener,true);},
    };
  }
  private extensions:Extension[];
  private createState(){return EditorState.create({doc:this.seed.text,extensions:[this.configuration.of(this.config()),this.extensions]});}
  private config():Extension[]{return[
    EditorState.readOnly.of(this.options.readOnly||this.options.disabled),
    EditorView.editable.of(!this.options.readOnly&&!this.options.disabled),
    placeholder(this.options.placeholder??''),
    this.assistance?.extension??[],
    EditorView.contentAttributes.of({id:this.options.id??'','aria-label':this.options.label,'aria-multiline':'true','aria-readonly':String(this.options.readOnly),'aria-disabled':String(this.options.disabled),role:'textbox',tabindex:this.options.disabled?'-1':'0',lang:this.options.locale==='zh'?'zh-CN':'en',spellcheck:'false'}),
  ];}
  private createAssistance(){
    if(this.options.authoring===false)return null;
    return createSourceAssistance({
      analysisChanged,
      locale:this.options.locale,compileOptions:this.options.compileOptions,
      coordinates:state=>state.field(this.coordinates),
      analysis:source=>this.analysis?.model===this.model&&this.source===source?this.analysis.value:undefined,
    });
  }
  get model(){return this.view.state.field(this.coordinates);}
  get source(){return this.model.source;}
  get canUndo(){return undoDepth(this.view.state)>0;}
  get canRedo(){return redoDepth(this.view.state)>0;}
  get composing(){return this.composingSession||this.view.compositionStarted;}
  private emit(){for(const listener of this.listeners)listener();this.options.onUpdate();}
  private updated(update:ViewUpdate){
    if(this.disposed||this.suppressed)return;
    const previous=update.startState.field(this.coordinates),next=update.state.field(this.coordinates);
    if(previous.source!==next.source){
      this.pendingAnalysis=null;
      // An IME commit belongs to the outgoing document. The host has already
      // selected a new one and must never receive this text under the new key.
      if(this.pendingExternal?.reset)return;
      const baseRevision=this.revision++;
      const changes=update.transactions.some(tr=>tr.effects.some(e=>e.is(rawSource)))?difference(previous.source,next.source):(()=>{
        const normalized:SourceChange[]=[];update.changes.iterChanges((from,to,_a,_b,insert)=>normalized.push({from,to,insert:insert.toString()}));return previous.apply(normalized).changes;
      })();
      this.options.onChange(next.source,{previousSource:previous.source,baseRevision,revision:this.revision,source:next.source,changes,selection:this.selection(update.state),composing:update.view.compositionStarted});
    }
    if(update.docChanged||update.selectionSet||update.focusChanged)this.emit();
  }
  selection(state=this.view.state):SourceSelection{
    const model=state.field(this.coordinates),range=state.selection.main;
    return{start:model.toSource(range.from),end:model.toSource(range.to)};
  }
  setOptions(options:ControllerOptions){
    const authoringChanged=this.options.authoring!==options.authoring||this.options.authoringOptionsKey!==options.authoringOptionsKey||
      (options.authoringOptionsKey===undefined&&this.options.compileOptions!==options.compileOptions);
    const generationChanged=this.options.documentKey!==options.documentKey||this.options.sourceRevision!==options.sourceRevision;
    // A host can advance the generation without changing the text (e.g.
    // restoring an identical snapshot). There is no CM document transaction
    // in that case to invalidate a pending completion or dismiss signature help.
    const revisionOnly=generationChanged&&this.optionsRevision===this.revision;
    this.optionsRevision=this.revision;
    const assistanceChanged=authoringChanged||this.options.locale!==options.locale;
    const changed=assistanceChanged||this.options.readOnly!==options.readOnly||this.options.disabled!==options.disabled||this.options.label!==options.label||this.options.placeholder!==options.placeholder||this.options.id!==options.id;
    const locked=options.readOnly||options.disabled;
    this.options=options;
    if(this.disposed)return;
    if(authoringChanged||generationChanged){
      this.pendingAnalysis=null;
      this.analysis=null;
      if(revisionOnly){
        this.assistance?.cancel();
        if(!this.composing){
          closeCompletion(this.view);
          this.assistance?.dismissHelp(this.view);
        }
      }
      if(!this.composing&&diagnosticCount(this.view.state))this.view.dispatch(setDiagnostics(this.view.state,[]));
    }
    if(!changed)return;
    if(assistanceChanged||locked)closeCompletion(this.view);
    if(assistanceChanged){
      this.assistance?.dismissHelp(this.view);
      this.assistance?.destroy();
      this.assistance=this.createAssistance();
    }
    this.view.dispatch({effects:[this.configuration.reconfigure(this.config()),...(authoringChanged?[analysisChanged.of(null)]:[])]});
  }
  setExternal(value:string,reset=false){
    if(this.disposed)return;
    if(reset){this.assistance?.reset();this.pendingAnalysis=null;}
    if(this.composingSession||this.view.compositionStarted){
      // The latest host snapshot wins; a document switch stays a reset.
      this.pendingExternal={value,reset:reset||this.pendingExternal?.reset===true};
      return;
    }
    if(!reset&&value===this.source)return;
    this.pendingExternal=null;
    this.applyExternal(value,reset);
  }
  private applyExternal(value:string,reset:boolean){
    this.analysis=null;this.pendingAnalysis=null;
    if(!reset&&this.applyStreaming(value)){this.emit();return;}
    this.seed=new SourceCoordinates(value);this.suppressed=true;
    try{this.view.setState(this.createState());this.view.scrollDOM.scrollTop=0;}finally{this.suppressed=false;}
    this.emit();
  }
  /** Applies a related snapshot in place so selection, history, and scroll survive. */
  private applyStreaming(value:string):boolean{
    const previous=this.model,next=new SourceCoordinates(value,previous.preferredLineBreak);
    const changes=difference(previous.text,next.text),change=changes[0];
    if(change&&!related(previous.text,next.text,change))return false;
    this.seed=next;this.suppressed=true;
    try{this.view.dispatch({changes:change?[change]:undefined,effects:rawSource.of(value),annotations:Transaction.addToHistory.of(false)});}finally{this.suppressed=false;}
    return true;
  }
  private flushExternal():boolean{
    const pending=this.pendingExternal;
    if(!pending||this.disposed||this.view.compositionStarted||pending.value===this.source&&!pending.reset)return false;
    this.pendingExternal=null;
    this.applyExternal(pending.value,pending.reset);
    return true;
  }
  /** Wait for CodeMirror to finish its own composition flush before applying. */
  private settleComposition(attempt=0){
    if(this.disposed)return;
    if(this.composingSession||this.view.compositionStarted){
      if(attempt<40)setTimeout(()=>this.settleComposition(attempt+1),0);
      return;
    }
    if(!this.flushExternal())this.emit();
  }
  edit(edit:EditorEdit){
    if(this.options.disabled||this.options.readOnly||this.disposed||this.composing||this.pendingExternal?.reset)return;
    const next=new SourceCoordinates(edit.value),changes=difference(this.model.text,next.text);
    this.view.dispatch({changes:changes.length?changes:undefined,effects:rawSource.of(edit.value),selection:EditorSelection.single(next.toView(edit.selection.start),next.toView(edit.selection.end)),annotations:[programmatic.of(true),isolateHistory.of('full')]});
    this.view.focus();
  }
  focus(selection?:SourceSelection,revealPanelTarget=false){
    if(this.disposed||this.options.disabled||this.pendingExternal?.reset||this.composing)return;
    if(selection){
      if(!isSourceRange(this.source,selection))return;
      const model=this.model,{documentKey,sourceRevision}=this.options;
      const current=()=>!this.disposed&&this.model===model&&this.options.documentKey===documentKey
        &&this.options.sourceRevision===sourceRevision&&!this.pendingExternal?.reset;
      const start=model.toView(selection.start),end=model.toView(selection.end);
      this.revealTarget=start;
      this.view.dispatch({selection:EditorSelection.single(start,end),effects:EditorView.scrollIntoView(start,{y:'center'})});
      this.view.requestMeasure({
        key:this,
        read:view=>{
          if(!current())return null;
          const range=view.state.selection.main;
          if(range.anchor!==start||range.head!==end)return null;
          const caret=view.coordsAtPos(start),scroller=view.scrollDOM;
          if(!caret)return null;
          const bounds=scroller.getBoundingClientRect();
          return scroller.scrollTop+((caret.top+caret.bottom)/2-(bounds.top+scroller.clientTop+scroller.clientHeight/2));
        },
        write:(top,view)=>{if(top!==null&&current())view.scrollDOM.scrollTop=top;},
      });
    }
    this.view.focus();
    // A user may have scrolled below the editor to reach the references or
    // diagnostics panel. Reveal the frame for those explicit jumps only.
    // Toolbar edits and imperative focus must preserve the host's scroll.
    if(revealPanelTarget&&selection)this.view.dom.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }
  undo(){if(!this.options.disabled&&!this.options.readOnly)undo(this.view);}
  redo(){if(!this.options.disabled&&!this.options.readOnly)redo(this.view);}
  setAnalysis(value:AuthorAnalysis|null,source:string,diagnostics:readonly Diagnostic[]=[]){
    if(this.disposed||source!==this.source||this.pendingExternal?.reset)return;
    // Firefox starts a multiline composition by deleting the selection. Do not
    // redraw decorations while its native replacement is still being inserted.
    if(this.composing||this.analysisTimer!==null){this.pendingAnalysis={value,model:this.model,diagnostics};return;}
    this.pendingAnalysis=null;
    const model=this.model;
    this.analysis=value?{model,value}:null;
    const owner=this.analysis;
    const actions=(diagnostic:Diagnostic)=>{
      if(!value||!this.assistance||this.view.state.readOnly)return;
      const fix=localQuickFixForDiagnostic(source,value,diagnostic);
      if(!fix||!isSourceRange(source,fix.range))return;
      return [{
        name:quickFixLabel(this.options.locale,fix),
        apply:()=>{
          if(this.disposed||this.composing||this.view.state.readOnly||this.model!==model||this.analysis!==owner)return;
          const edit=verifiedQuickFix(source,this.options.compileOptions,diagnostic,fix);
          if(edit&&this.model===model&&this.analysis===owner)this.edit(edit);
        },
      }];
    };
    const lint = diagnostics.filter(diagnostic=>isSourceRange(source,diagnostic.range)).map(diagnostic => ({
      actions: actions(diagnostic),
      from: model.toView(diagnostic.range.start),
      to: model.toView(diagnostic.range.end),
      severity: diagnostic.severity,
      message: diagnostic.message,
      renderMessage: (view:EditorView) => {
        const document = view.dom.ownerDocument;
        const severity = document.createElement('span');
        severity.className = 'rmd-diagnostic-severity';
        severity.textContent = AUTHORING_COPY[this.options.locale].diagnosticSeverity[diagnostic.severity];
        const message = document.createElement('span');
        message.textContent = diagnostic.message;
        const content = document.createDocumentFragment();
        content.append(severity, message);
        if (diagnostic.relatedRanges?.length) {
          const related = document.createElement('ul');
          for (const item of diagnostic.relatedRanges) {
            const entry = document.createElement('li');
            const position = model.toView(item.range.start);
            const {number, from} = view.state.doc.lineAt(position);
            const label = item.role === 'definition'
              ? (this.options.locale === 'zh' ? '宏定义' : 'Macro definition')
              : (this.options.locale === 'zh' ? '宏调用' : 'Macro call');
            entry.textContent = `${label} · ${number}:${position - from + 1}`;
            related.append(entry);
          }
          content.append(related);
        }
        return content;
      },
    }));
    // Both effects describe the same source. Install the lint field lazily:
    // an empty initial report does not need a second view reconfiguration.
    const refresh={effects:analysisChanged.of(null)};
    if(lint.length||diagnosticCount(this.view.state))this.view.dispatch(refresh,setDiagnostics(this.view.state,lint));
    else this.view.dispatch(refresh);
  }
  private decorations(view:EditorView):DecorationSet|null{
    const model=view.state.field(this.coordinates),analysis=this.analysis;
    // Results trail each edit by a Worker round trip. A missing or stale
    // analysis keeps the mapped decorations instead of blanking the source
    // until the next result arrives.
    if(!analysis||analysis.model!==model)return null;
    const tokens=analysis.value.tokens,ranges=[];
    for(const visible of view.visibleRanges){
      const from=model.toSource(visible.from),to=model.toSource(visible.to);let low=0,high=tokens.length;
      while(low<high){const mid=(low+high)>>>1;if(tokens[mid].range.end<=from)low=mid+1;else high=mid;}
      for(let i=low;i<tokens.length&&tokens[i].range.start<to;i++){
        const token=tokens[i],start=model.toView(Math.max(from,token.range.start)),end=model.toView(Math.min(to,token.range.end));
        if(end>start)ranges.push(Decoration.mark({class:'author-token author-token-'+token.kind.replace(/[^a-z0-9_-]/gi,'').slice(0,40)}).range(start,end));
      }
    }
    return Decoration.set(ranges,true);
  }
  destroy(){if(this.disposed)return;this.disposed=true;if(this.analysisTimer!==null)clearTimeout(this.analysisTimer);this.pendingAnalysis=null;this.pendingExternal=null;this.composingSession=false;this.listeners.clear();this.view.destroy();this.assistance?.destroy();}
}
