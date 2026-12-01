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

  it('keeps one in-flight job and posts only the newest waiting query',async()=>{
    const requests:CompletionRequest[]=[];
    const worker={
      onmessage:null as ((event:{data:CompletionResponse})=>void)|null,
      postMessage(request:CompletionRequest) {requests.push(structuredClone(request));},
      terminate:vi.fn(),
    };
    const factory=vi.fn(()=>worker as unknown as Worker);
    const query=createCompletionQuery(factory);
    const oldOwner={};
    const old=query.run(source,source.length,{observer:{onTrace:()=>{}}},oldOwner);
    expect(requests[0].options?.observer).toBeUndefined();
    const superseded=query.run(source+'a',source.length+1);
    const next=query.run(source,source.length);
    query.cancel(oldOwner);
    expect(requests).toHaveLength(1);
    expect(await old).toEqual([]);
    expect(await superseded).toEqual([]);
    worker.onmessage?.({data:{id:requests[0].id,items:[]}});
    expect(requests.map(item=>item.source)).toEqual([source,source]);
    expect(requests[1].id).toBe(requests[0].id+2);
    worker.onmessage?.({data:{id:requests[0].id,items:[]}});
    worker.onmessage?.({data:{id:requests[1].id,items:plot}});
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
