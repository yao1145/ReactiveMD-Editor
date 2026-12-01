import {describe,expect,it,vi} from 'vitest';
import {completionWorkerThreshold,createCompletionQuery,type CompletionRequest,type CompletionResponse} from '../src/codemirror/completion-query';

const source = 'ordinary paragraph\n\n'.repeat(completionWorkerThreshold / 20) + '<pl';
const plot = [{kind:'tag',label:'plot',insertText:'plot',range:{start:source.length-2,end:source.length}}] satisfies CompletionResponse['items'];

describe('completion queries',()=>{
  it('keeps short documents synchronous without starting a Worker',()=>{
    const factory=vi.fn<()=>Worker>();
    const query=createCompletionQuery(factory);
    expect(query.run('<pl',3)).toMatchObject([{label:'plot'}]);
    expect(factory).not.toHaveBeenCalled();
  });

  it('reuses the Worker, cancels outdated results, and terminates on destroy',async()=>{
    const requests:CompletionRequest[]=[];
    const worker={
      onmessage:null as ((event:{data:CompletionResponse})=>void)|null,
      postMessage(request:CompletionRequest) {requests.push(structuredClone(request));},
      terminate:vi.fn(),
    };
    const factory=vi.fn(()=>worker as unknown as Worker);
    const query=createCompletionQuery(factory);
    const old=query.run(source,source.length,{observer:{onTrace:()=>{}}});
    expect(requests[0].options?.observer).toBeUndefined();
    query.cancel();
    const next=query.run(source,source.length);
    worker.onmessage?.({data:{id:requests[0].id,items:[]}});
    worker.onmessage?.({data:{id:requests[1].id,items:plot}});
    expect(await old).toEqual([]);
    expect(await next).toEqual(plot);
    expect(factory).toHaveBeenCalledTimes(1);
    query.destroy();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('falls back to the engine when the platform cannot create a Worker',()=>{
    const query=createCompletionQuery(()=>{throw new Error('Worker unavailable');});
    expect(query.run(source,source.length)).toMatchObject([{label:'plot'}]);
  });
});
