import * as authoring from 'reactive-md/authoring';

// Peer 0.11.0 has the authoring entry but predates these optional services.
// Probe its ESM namespace rather than requesting missing static exports, which
// would prevent Node and production bundlers from loading the editor at all.
function capability<K extends 'localSignatureAt' | 'localQuickFixForDiagnostic'>(name: K): typeof authoring[K] {
  const service = Reflect.get(authoring, name);
  return typeof service === 'function' ? service : (() => undefined);
}

export const localSignatureAt = capability('localSignatureAt');
export const localQuickFixForDiagnostic = capability('localQuickFixForDiagnostic');
