import {completeLocalSource,type LocalCompileOptions} from 'reactive-md/authoring';

type CompletionItems = import('../contracts/authoring').AuthorCompletion[];
export interface CompletionRequest {
  id:number;
  source:string;
  offset:number;
  options?:LocalCompileOptions;
}
export interface CompletionResponse {
  id:number;
  items?:CompletionItems;
}
interface Job {
  request:CompletionRequest;
  owner:object;
  cancelled:boolean;
  fallback():void;
  resolve(items:CompletionItems):void;
}

// Whole-document authoring queries can exceed a frame on longer documents.
export const completionWorkerThreshold = 16_000;

export function createCompletionQuery(makeWorker = () =>
  new Worker(new URL('./completion-worker.ts',import.meta.url),{type:'module'}),
) {
  let worker:Worker|undefined;
  let unavailable = false;
  let nextId = 0;
  let active:Job|undefined;
  let pending:Job|undefined;

  function cancelJob(job:Job|undefined,owner?:object) {
    if (!job || (owner && job.owner !== owner)) return;
    job.cancelled = true;
    job.resolve([]);
  }

  function postNext() {
    if (active || !pending) return;
    const job = pending;
    pending = undefined;
    if (!worker) {
      job.fallback();
      return;
    }
    active = job;
    try {
      worker.postMessage(job.request);
    } catch {
      active = undefined;
      job.fallback();
    }
  }

  function stopWorker() {
    if (!worker) return;
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    worker = undefined;
  }

  function ensureWorker() {
    if (unavailable) return;
    if (worker) return worker;
    try {
      worker = makeWorker();
    } catch {
      unavailable = true;
      return;
    }
    const current = worker;
    worker.onmessage = ({data}:MessageEvent<CompletionResponse>) => {
      if (current !== worker) return;
      const job = active;
      if (!job || data?.id !== job.request.id) return;
      active = undefined;
      if (!job.cancelled) {
        if (data.items) job.resolve(data.items);
        else job.fallback();
      }
      postNext();
    };
    worker.onerror = worker.onmessageerror = () => {
      if (current !== worker) return;
      unavailable = true;
      stopWorker();
      const job = active;
      active = undefined;
      if (job && !job.cancelled) job.fallback();
      postNext();
    };
    return worker;
  }

  function cancel(owner?:object) {
    cancelJob(active,owner);
    if (pending && (!owner || pending.owner === owner)) {
      cancelJob(pending,owner);
      pending = undefined;
    }
  }

  return {
    run(source:string,offset:number,options?:LocalCompileOptions,owner:object = {}):CompletionItems | Promise<CompletionItems> {
      cancel();
      const sync = () => completeLocalSource(source,offset,options,{includeFunctions:true});
      if (source.length < completionWorkerThreshold || !ensureWorker()) return sync();
      return new Promise((resolve,reject) => {
        const snapshot = options && {...options,observer:undefined};
        pending = {
          request:{id:++nextId,source,offset,options:snapshot},
          owner,
          cancelled:false,
          resolve,
          fallback() {
            try { resolve(sync()); } catch(error) { reject(error); }
          },
        };
        postNext();
      });
    },
    cancel,
    destroy() {
      cancel();
      active = undefined;
      stopWorker();
    },
  };
}
