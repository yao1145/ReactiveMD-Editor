import {completeLocalSource} from 'reactive-md/authoring';
import type {CompletionRequest,CompletionResponse} from './completion-query';

globalThis.onmessage = ({data}:MessageEvent<CompletionRequest>) => {
  const {id,source,offset,options} = data;
  let items:CompletionResponse['items'];
  try {
    items = completeLocalSource(source,offset,options,{includeFunctions:true});
  } catch {
    items = undefined;
  }
  globalThis.postMessage({id,items} satisfies CompletionResponse);
};
