/** @vitest-environment jsdom */
import {act,createRef} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {EditorView,runScopeHandlers} from '@codemirror/view';
import {currentCompletions,startCompletion} from '@codemirror/autocomplete';
import {forEachDiagnostic,type Action} from '@codemirror/lint';
import {localCompileOptionsKey} from 'reactive-md';
import {analyzeLocalSource} from 'reactive-md/authoring';
import {negotiateLocalDocumentExpressions,LOCAL_DOCUMENT_EXPRESSIONS_PROTOCOL_V2} from 'reactive-md/sdk';
import {ReactiveMarkdownEditor,type ReactiveMarkdownEditorHandle,type EditorTransaction} from '../src';
import {CodeEditorController} from '../src/codemirror/controller';

Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
Range.prototype.getClientRects=()=>[] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect=()=>new DOMRect();
HTMLElement.prototype.scrollIntoView=()=>{};

const compileOptions={
  documentExpressionsV2:negotiateLocalDocumentExpressions({
    target:'document',protocols:[LOCAL_DOCUMENT_EXPRESSIONS_PROTOCOL_V2],sdkRange:'^0.7.0',
    functions:[{name:'discount',version:'1.0.0',result:'number',dependencies:[],
      parameters:[{name:'price',kind:'number'},{name:'rate',kind:'number'}],body:'price * (1 - rate / 100)'}],
  }),
};
const prefix='中文🧾\r\n\r\n<number bind="price" label="Price" initial="200">\r\n<number bind="rate" label="Rate" initial="15">\r\n\r\n';
let root:Root;
afterEach(async()=>{await act(async()=>root.unmount());document.body.replaceChildren();});

function mount(){
  const host=document.createElement('div');
  document.body.append(host);
  root=createRoot(host);
  const ref=createRef<ReactiveMarkdownEditorHandle>();
  const transactions:EditorTransaction[]=[];
  let revision=0;
  const render=async(source:string,documentKey='A',locale:'en'|'zh'='en',pending=false)=>{
    const analysis=analyzeLocalSource(source,compileOptions);
    const envelope={source,optionsKey:localCompileOptionsKey(compileOptions),analysis,documentKey,revision:++revision};
    await act(async()=>root.render(<ReactiveMarkdownEditor ref={ref} locale={locale} value={source} onChange={()=>{}}
      onTransaction={tr=>transactions.push(tr)} compileOptions={compileOptions} documentKey={documentKey}
      sourceRevision={revision} analysis={pending?null:envelope} diagnostics={analysis.diagnostics}/>));
    return EditorView.findFromDOM(ref.current!.getEditorElement()!)!;
  };
  return {host,ref,transactions,render};
}

describe('CodeMirror document function authoring',()=>{
  it('completes a call in one transaction, placing the caret inside its parentheses',async()=>{
    const {ref,transactions,render}=mount();
    const source=prefix+'{{ dis';
    const view=await render(source);
    await act(async()=>{ref.current!.focus({start:source.length,end:source.length});startCompletion(view);});
    await vi.waitFor(()=>expect(currentCompletions(view.state).find(c=>c.label==='discount')?.detail).toBe('discount(price: number, rate: number): number'));
    await act(async()=>{runScopeHandlers(view,new KeyboardEvent('keydown',{key:'Tab'}),'editor');});
    expect(ref.current!.getSource()).toBe(prefix+'{{ discount()');
    const caret=ref.current!.getSource().length-1;
    expect(ref.current!.getSelection()).toEqual({start:caret,end:caret});
    expect(transactions).toHaveLength(1);
    await act(async()=>ref.current!.undo());
    expect(ref.current!.getSource()).toBe(source);
  });

  it('shows the active argument and all references, including a computed value and an unfinished call',async()=>{
    const {host,ref,render}=mount();
    const source=prefix+'<computed name="total" value="{{ discount(price, rate) }}">\r\n\r\n{{ discount(max(42, 90), ra';
    await render(source,'A','zh');
    await act(async()=>ref.current!.focus({start:source.length,end:source.length}));
    expect(host.querySelector('[data-function="discount"]')?.textContent).toContain('宿主函数');
    await vi.waitFor(()=>expect(host.querySelector('.rmd-function-signature strong')?.textContent).toBe('rate: number'));
    const locations=host.querySelectorAll<HTMLButtonElement>('[data-function-location]');
    expect(locations).toHaveLength(2);
    await act(async()=>locations[0].click());
    expect(ref.current!.getSelection()).toEqual({start:source.indexOf('discount'),end:source.indexOf('discount')+8});
  });

  it('retires signature help, panel items and queued CM completions on a text-identical revision',async()=>{
    const {host,ref,render,transactions}=mount();
    const source=prefix+'{{ discount(price, ra';
    const view=await render(source);
    await act(async()=>ref.current!.focus({start:source.length,end:source.length}));
    await vi.waitFor(()=>expect(host.querySelector('.rmd-function-signature strong')?.textContent).toBe('rate: number'));
    await act(async()=>host.querySelector<HTMLButtonElement>('[data-authoring-action="suggest"]')!.click());
    expect(host.querySelector('.authoring-completion-label')?.textContent).toBe('rate');
    await act(async()=>{startCompletion(view);});
    const completion=await vi.waitFor(()=>{
      const item=currentCompletions(view.state).find(c=>c.label==='rate');
      expect(item?.apply).toBeTypeOf('function');
      return item!;
    });
    const end=view.state.doc.length;
    await render(source,'A','en',true);
    expect(host.querySelector('.authoring-completion')).toBeNull();
    await vi.waitFor(()=>expect(host.querySelector('.rmd-function-signature')).toBeNull());
    await act(async()=>{if(typeof completion.apply==='function')completion.apply(view,completion,end-2,end);});
    expect(ref.current!.getSource()).toBe(source);
    expect(transactions).toHaveLength(0);
    await render(source);
    await vi.waitFor(()=>expect(host.querySelector('.rmd-function-signature strong')?.textContent).toBe('rate: number'));
  });

  it('does not finish a deferred scroll after the host has selected another revision',async()=>{
    const {ref,render}=mount();
    const source=prefix+'{{ discount(price, rate) }}';
    const view=await render(source);
    const measurements=vi.spyOn(view,'requestMeasure');
    const start=source.lastIndexOf('rate');
    await act(async()=>ref.current!.selectRange({start,end:start+4}));
    const scroll=measurements.mock.calls.map(([request])=>request).find(item=>item?.key instanceof CodeEditorController);
    measurements.mockRestore();
    expect(scroll?.write).toBeTypeOf('function');
    await render(source,'A','en',true);
    view.scrollDOM.scrollTop=10;
    expect(scroll!.read(view)).toBeNull();
    scroll!.write!(55,view);
    expect(view.scrollDOM.scrollTop).toBe(10);
  });

  it('offers an exact diagnostic jump and a single undoable repair in the panel and CM lint menu',async()=>{
    const {host,ref,render,transactions}=mount();
    const source=prefix+'{{ discount(price) }}';
    const view=await render(source);
    const position=source.lastIndexOf(')');
    const locate=host.querySelector<HTMLButtonElement>('[data-authoring-diagnostic] .authoring-location')!;
    await act(async()=>locate.click());
    expect(ref.current!.getSelection()).toEqual({start:position,end:position+1});
    const actions:Action[]=[];
    forEachDiagnostic(view.state,d=>actions.push(...(d.actions??[])));
    expect(actions.map(action=>action.name)).toEqual(['Insert argument: rate']);
    await act(async()=>host.querySelector<HTMLButtonElement>('[data-authoring-fix="insert-argument"]')!.click());
    expect(ref.current!.getSource()).toBe(prefix+'{{ discount(price, rate) }}');
    expect(transactions).toHaveLength(1);
    await act(async()=>ref.current!.undo());
    expect(ref.current!.getSource()).toBe(source);
    await render(source,'B');
    await act(async()=>actions[0].apply(view,0,0));
    expect(ref.current!.getSource()).toBe(source);
    expect(transactions).toHaveLength(2);
    const fresh:Action[]=[];
    forEachDiagnostic(view.state,d=>fresh.push(...(d.actions??[])));
    await act(async()=>fresh[0].apply(view,0,0));
    expect(ref.current!.getSource()).toBe(prefix+'{{ discount(price, rate) }}');
  });

  it('renames only active references and undoes them as one edit',async()=>{
    const {host,ref,render,transactions}=mount();
    const suffix='\r\n\r\nprice {{ "price" }}\r\n\r\n~~~\r\n{{ discount(price, rate) }}\r\n~~~';
    const source=prefix+'{{ discount(price, rate) }}'+suffix;
    await render(source);
    const input=host.querySelector<HTMLInputElement>('[data-authoring-action="rename-input"]')!;
    const button=host.querySelector<HTMLButtonElement>('[data-authoring-action="rename"]')!;
    const rename=async(value:string)=>{
      await act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      });
      await act(async()=>button.click());
    };
    await rename('rate');
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/already exists/);
    expect(transactions).toHaveLength(0);
    await rename('cost');
    expect(ref.current!.getSource()).toBe(prefix.replace('price','cost')+'{{ discount(cost, rate) }}'+suffix);
    expect(transactions).toHaveLength(1);
    await act(async()=>ref.current!.undo());
    expect(ref.current!.getSource()).toBe(source);
  });
});
