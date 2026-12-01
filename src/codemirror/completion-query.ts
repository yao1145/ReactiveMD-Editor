import {completeLocalSource,type LocalCompileOptions} from 'reactive-md/authoring';

type CompletionItems = ReturnType<typeof completeLocalSource>;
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

// Whole-document authoring queries can exceed a frame on longer documents.
export const completionWorkerThreshold = 16_000;

export function createCompletionQuery(makeWorker = () =>
  new Worker(new URL('./completion-worker.ts',import.meta.url),{type:'module'}),
) {
  let worker:Worker|undefined;
  let unavailable = false;
  let nextId = 0;
  let cancel: (()=>void)|undefined;

  function ensureWorker() {
    if (unavailable) return;
    try {
      return worker ??= makeWorker();
    } catch {
      unavailable = true;
    }
  }

  function stopWorker() {
    worker?.terminate();
    worker = undefined;
  }

  return {
    run(source:string,offset:number,options?:LocalCompileOptions):CompletionItems | Promise<CompletionItems> {
      cancel?.();
      const sync = () => completeLocalSource(source,offset,options);
      const target = source.length >= completionWorkerThreshold ? ensureWorker() : undefined;
      if (!target) return sync();
      return new Promise((resolve,reject) => {
        const id = ++nextId;
        const clear = () => {
          cancel = undefined;
          target.onmessage = target.onerror = target.onmessageerror = null;
        };
        const finish = (items:CompletionItems) => { clear(); resolve(items); };
        const fallback = () => {
          clear();
          try { resolve(sync()); } catch(error) { reject(error); }
        };
        cancel = () => finish([]);
        target.onmessage = ({data}:MessageEvent<CompletionResponse>) => {
          if (data?.id !== id) return;
          if (data.items) finish(data.items);
          else fallback();
        };
        target.onerror = target.onmessageerror = () => {
          unavailable = true;
          fallback();
          stopWorker();
        };
        try {
          const snapshot = options && {...options,observer:undefined};
          target.postMessage({id,source,offset,options:snapshot} satisfies CompletionRequest);
        } catch {
          fallback();
        }
      });
    },
    cancel() {
      cancel?.();
    },
    destroy() {
      cancel?.();
      stopWorker();
    },
  };
}
