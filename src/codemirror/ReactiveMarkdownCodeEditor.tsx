import {forwardRef,useEffect,useId,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {LocalCompileScheduler,localCompileOptionsKey} from 'reactive-md';
import type {AuthorAnalysis,Diagnostic} from 'reactive-md';
import type {EditorSurface} from '../contracts/surface';
import type {EditorEdit,EditorSelection,EditorViewMode} from '../contracts/types';
import {EDITOR_CHROME_COPY} from '../localization/editor-i18n';
import {EditorLocaleProvider} from '../localization/locale';
import {EditorToolbar} from '../components/editor-toolbar';
import {EditorViewBar} from '../components/editor-view-bar';
import {useCompactView} from '../mobile/use-compact-view';
import {useCompactToolbarChrome} from '../mobile/compact-toolbar';
import {mobileBarAttributes} from '../mobile/mobile-bar-attributes';
import {AuthoringPanel} from '../authoring/source-authoring';
import {CodeEditorController,type ControllerOptions} from './controller';
import type {EditorAuthorAnalysis,ReactiveMarkdownCodeEditorHandle,ReactiveMarkdownCodeEditorProps} from './types';
import type {SourceChange} from './source-coordinates';

const EMPTY:AuthorAnalysis={tokens:[],bindings:[],diagnostics:[]};
const cssSize=(size:number|string)=>typeof size==='number'?`${size}px`:size;

/** Viewport-rendered source editor. One mounted EditorView owns its DOM and history. */
export const ReactiveMarkdownCodeEditor=forwardRef<ReactiveMarkdownCodeEditorHandle,ReactiveMarkdownCodeEditorProps>(function ReactiveMarkdownCodeEditor(props,ref){
  const {value,locale='en',theme='auto',preview,viewMode,defaultViewMode='edit',height=560,minHeight=280,
    readOnly=false,disabled=false,toolbar=true,authoring=true,mobileBar=false}=props;
  const generatedId=useId(),id=props.id??`reactive-md-code-editor-${generatedId.replace(/:/g,'')}`;
  const copy=EDITOR_CHROME_COPY[locale];
  const frame=useRef<HTMLDivElement>(null),host=useRef<HTMLDivElement>(null),controller=useRef<CodeEditorController|null>(null);
  const latest=useRef(props);latest.current=props;
  // Returning to identical text (undo, ABA or switching documents) is still
  // a new revision. Retire the previous one before React batches the update.
  const [snapshot,setSnapshot]=useState({source:value}),live=useRef(snapshot);
  const {source}=snapshot;
  const updateSource=(source:string)=>{live.current={source};setSnapshot(live.current);};
  const [status,setStatus]=useState({undo:false,redo:false,composing:false});
  const statusRef=useRef(status);
  const [internalView,setInternalView]=useState<EditorViewMode>(defaultViewMode);
  const [workerAnalysis,setWorkerAnalysis]=useState<(EditorAuthorAnalysis & {
    owner:object; snapshot:typeof snapshot; diagnostics:readonly Diagnostic[];
  })|null>(null);
  const scheduler=useRef<LocalCompileScheduler|null>(null);
  const scheduled=useRef<typeof snapshot|null>(null);
  const optionsKey=localCompileOptionsKey(props.compileOptions),keyRef=useRef(optionsKey);keyRef.current=optionsKey;
  const previous=useRef({value,documentKey:props.documentKey});
  // Pending acknowledgements retain inverse edits, not a full document per key.
  const acknowledgements=useRef<SourceChange[][]>([]);
  const surfaceListeners=useRef(new Set<()=>void>());
  const surface=useMemo<EditorSurface>(()=>({
    read:()=>controller.current?.surface.read()??{value:live.current.source,selection:{start:0,end:0}},
    element:()=>controller.current?.surface.element()??null,
    subscribe(listener){surfaceListeners.current.add(listener);return()=>{surfaceListeners.current.delete(listener);};},
    listenKeyDown(listener){return controller.current?.surface.listenKeyDown(listener)??(()=>{});},
  }),[]);
  const config=():ControllerOptions=>({value:latest.current.value,readOnly:latest.current.readOnly??false,disabled:latest.current.disabled??false,
    label:latest.current.ariaLabel??EDITOR_CHROME_COPY[latest.current.locale??'en'].sourceLabel,locale:latest.current.locale??'en',
    placeholder:latest.current.placeholder,id,authoring,compileOptions:latest.current.compileOptions,authoringOptionsKey:optionsKey,
    documentKey:latest.current.documentKey,sourceRevision:latest.current.sourceRevision,
    onChange(next,transaction){
      updateSource(next);
      let delta=0;
      acknowledgements.current.push(transaction.changes.map(change=>{
        const from=change.from+delta;delta+=change.insert.length-(change.to-change.from);
        return {from,to:from+change.insert.length,insert:transaction.previousSource.slice(change.from,change.to)};
      }));
      if(acknowledgements.current.length>120)acknowledgements.current.shift();
      latest.current.onTransaction?.(transaction);latest.current.onChange(next);
    },
    onUpdate(){
      const view=controller.current;
      if(view){const previous=statusRef.current,next={undo:view.canUndo,redo:view.canRedo,composing:view.composing};
        if(previous.undo!==next.undo||previous.redo!==next.redo||previous.composing!==next.composing){statusRef.current=next;setStatus(next);}}
      for(const listener of surfaceListeners.current)listener();
    },
  });
  const hasPreview=preview!==undefined&&preview!==null,requested=hasPreview?viewMode??internalView:'edit';
  // Read the frame before attaching CodeMirror: measuring afterwards forces
  // synchronous layout of the newly rendered source and its line gutters.
  const {view:currentView,allowSplit}=useCompactView(frame,requested);
  useLayoutEffect(()=>{
    if(!host.current)return;
    const view=new CodeEditorController(host.current,config());controller.current=view;
    return()=>{controller.current=null;view.destroy();};
  },[]);
  useLayoutEffect(()=>{controller.current?.setOptions(config());});
  useLayoutEffect(()=>{
    const before=previous.current;previous.current={value,documentKey:props.documentKey};
    const reset=before.documentKey!==props.documentKey;
    if(!reset&&before.value===value)return;
    if(!reset){
      let candidate=controller.current?.source??live.current.source;
      if(candidate===value){acknowledgements.current=[];return;}
      for(let index=acknowledgements.current.length-1;index>=0;index--){
        const pieces:string[]=[];let cursor=0;
        for(const edit of acknowledgements.current[index]){pieces.push(candidate.slice(cursor,edit.from),edit.insert);cursor=edit.to;}
        pieces.push(candidate.slice(cursor));candidate=pieces.join('');
        if(candidate===value){acknowledgements.current.splice(0,index);return;}
      }
    }
    acknowledgements.current=[];
    controller.current?.setExternal(value,reset);updateSource(value);
  },[value,props.documentKey]);
  const privateAnalysis=authoring&&props.analysis===undefined;
  // The same text and options can appear in another document or in the
  // newly selected backend. Retire the previous envelope at render time.
  const analysisOwner=useMemo(()=>({}),[privateAnalysis,optionsKey,props.createAnalysisWorker,
    props.analysisBackend,props.documentKey,props.observer]);
  const completionOwner=useMemo(()=>({}),[snapshot,props.sourceRevision,analysisOwner]);
  useLayoutEffect(()=>{
    if(!privateAnalysis)return;
    const worker=new LocalCompileScheduler({
      backend:props.analysisBackend,
      createWorker:()=>latest.current.createAnalysisWorker?.() ?? (props.analysisBackend !== 'v2'
        ? new Worker(new URL('./analysis-v3-worker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('./analysis-worker.ts', import.meta.url), { type: 'module' })),
      includeAuthorAnalysis:true,shareResults:true,delay:20,
      observer: latest.current.observer,
      onResult(outcome){
        const key=localCompileOptionsKey(outcome.options);
        if(scheduled.current===live.current&&outcome.source===live.current.source&&key===keyRef.current){
          setWorkerAnalysis({owner:analysisOwner,snapshot:live.current,source:outcome.source,optionsKey:key,
            analysis:outcome.analysis??EMPTY,diagnostics:outcome.result.diagnostics});
        }
      },
    });
    scheduler.current=worker;
    return()=>{scheduler.current=null;scheduled.current=null;worker.dispose();};
  },[privateAnalysis,analysisOwner]);
  useLayoutEffect(()=>{
    const worker=scheduler.current;
    if(!worker||snapshot!==live.current||snapshot===scheduled.current)return;
    if(scheduled.current?.source===source)worker.cancel();
    scheduled.current=snapshot;
    worker.schedule(source,latest.current.compileOptions);
  },[snapshot,analysisOwner]);
  const own=workerAnalysis?.owner===analysisOwner&&workerAnalysis.snapshot===snapshot?workerAnalysis:null;
  const envelope=props.analysis===undefined?own:props.analysis;
  const generationMatches=privateAnalysis||!!envelope&&(
    props.sourceRevision===undefined&&envelope.revision===undefined
      ? envelope.documentKey===undefined||envelope.documentKey===props.documentKey
      : Number.isSafeInteger(props.sourceRevision)&&props.sourceRevision===envelope.revision&&props.documentKey===envelope.documentKey
  );
  const analysisCurrent=Boolean(authoring&&generationMatches&&envelope?.source===source&&envelope.optionsKey===optionsKey);
  const analysis=analysisCurrent&&envelope?envelope.analysis:EMPTY;
  const diagnostics=props.diagnostics??own?.diagnostics??analysis.diagnostics;
  useEffect(()=>{
    const view=controller.current;
    if(!view||snapshot!==live.current||status.composing)return;
    // An edit outruns its analysis by a Worker round trip; keep the mapped
    // decorations until the matching result replaces them.
    if(authoring&&!analysisCurrent)return;
    view.setAnalysis(analysis,source,diagnostics);
  },[analysis,analysisCurrent,snapshot,diagnostics,props.documentKey,props.sourceRevision,optionsKey,authoring,status.composing]);
  const current=()=>live.current===snapshot&&props.documentKey===latest.current.documentKey
    &&props.sourceRevision===latest.current.sourceRevision&&optionsKey===keyRef.current;
  const applyEdit=(edit:EditorEdit)=>{if(current())controller.current?.edit(edit);};
  const locate=(selection:EditorSelection)=>{if(current())controller.current?.focus(selection,true);};
  useImperativeHandle(ref,()=>({
    focus:selection=>controller.current?.focus(selection),selectRange:selection=>controller.current?.focus(selection),
    getSelection:()=>controller.current?.selection()??{start:0,end:0},getSource:()=>controller.current?.source??live.current.source,
    getEditorElement:()=>controller.current?.view.contentDOM??null,
    getVisibleRanges:()=>{const view=controller.current;return view?view.view.visibleRanges.map(range=>({start:view.model.toSource(range.from),end:view.model.toSource(range.to)})):[];},
    insertText(text){const view=controller.current;if(!view)return;const selection=view.selection(),next=view.source.slice(0,selection.start)+text+view.source.slice(selection.end),at=selection.start+text.length;view.edit({value:next,selection:{start:at,end:at}});},
    undo:()=>controller.current?.undo(),redo:()=>controller.current?.redo(),
  }),[]);
  const compactToolbar=useCompactToolbarChrome(locale);
  useLayoutEffect(()=>{if(currentView!=='preview')controller.current?.view.requestMeasure();},[currentView]);
  const changeView=(mode:EditorViewMode)=>{if(viewMode===undefined)setInternalView(mode);props.onViewModeChange?.(mode);};
  const locked=readOnly||disabled;
  return <EditorLocaleProvider locale={locale}><div className={`reactive-md-editor rmd-cm6${props.className?` ${props.className}`:''}`}
    data-editor-theme={theme} {...mobileBarAttributes(mobileBar)} lang={locale==='zh'?'zh-CN':'en'} style={props.style} role="group" aria-label={copy.region} aria-disabled={locked||undefined} inert={disabled||undefined}>
    <div className="editor-frame" ref={frame} data-editor-view={currentView} style={{height:cssSize(height),minHeight:cssSize(minHeight)}}>
      {toolbar?<EditorToolbar editorSurface={surface} onEdit={applyEdit} onUndo={()=>controller.current?.undo()} onRedo={()=>controller.current?.redo()}
        canUndo={status.undo} canRedo={status.redo} onExport={props.onExport} showExport={typeof props.onExport==='function'} disabled={locked}
        compileOptions={props.compileOptions} leading={props.toolbarLeading} status={props.toolbarStatus} compact={compactToolbar}/>:null}
      <div className="editor-workspace" data-view={currentView}>
        <div id={`${id}-source`} hidden={currentView==='preview'} className={`editor-shell${status.composing?' is-composing':''}`}>
          <div className="rmd-cm6-host" ref={host}/>
        </div>
        {hasPreview?<div id={`${id}-preview`} className="editor-preview" role="region" aria-label={copy.previewRegion} hidden={currentView==='edit'}>{preview}</div>:null}
      </div>
      <EditorViewBar source={source} mode={currentView} onModeChange={changeView} sourceId={`${id}-source`} previewId={`${id}-preview`} hasPreview={hasPreview} allowSplit={allowSplit} toolbar={toolbar&&!locked}/>
    </div>
    {authoring?<div hidden={currentView==='preview'}><AuthoringPanel key={props.documentKey} source={source} analysis={analysis} completionOwner={completionOwner}
      diagnostics={analysisCurrent?diagnostics:undefined}
      bindingDocument={props.document?.source===source?props.document:null}
      compileOptions={props.compileOptions} editorSurface={surface} pageSize={50} onEdit={applyEdit} onLocate={locate} disabled={locked||status.composing}/></div>:null}
  </div></EditorLocaleProvider>;
});
