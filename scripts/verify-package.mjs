import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
const root = fileURLToPath(new URL('..', import.meta.url));
const consumer = mkdtempSync(join(tmpdir(), 'reactive-md-editor-consumer-'));
function run(args, cwd=root) {
  const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8'});
  assert.equal(r.status,0,r.stdout+'\n'+r.stderr); return r.stdout;
}
const npm=args=>run([process.env.npm_execpath,...args]);
const archive=JSON.parse(npm(['pack','--ignore-scripts','--json','--pack-destination',consumer]))[0];
for (const required of ['THIRD_PARTY_NOTICES.md','LICENSE','README.md','README-ch.md','CHANGELOG.md','CHANGELOG-ch.md','dist/styles.css']) {
  assert.ok(archive.files.some(f=>f.path===required),`Packed archive is missing ${required}`);
}
const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
for (const specifier of ['.', './codemirror', './commands', './styles.css', './codemirror/styles.css', './package.json']) {
  assert.ok(Object.hasOwn(pkg.exports, specifier), `Stable editor package entry was removed: ${specifier}`);
}
// Opt into the same packed-consumer checks against a previous engine peer.
// The editor archive and its bundled Worker assets are always the current build.
const vendor=process.env.RMD_EDITOR_PEER_ARCHIVE
  ? resolve(root,process.env.RMD_EDITOR_PEER_ARCHIVE)
  : join(root,pkg.devDependencies['reactive-md'].slice(5));
writeFileSync(join(consumer,'package.json'),JSON.stringify({private:true,type:'module',dependencies:{
  'reactive-md': 'file:'+vendor.replaceAll('\\','/'),
  'reactive-md-editor':'file:'+join(consumer,archive.filename).replaceAll('\\','/'),
  react:pkg.devDependencies.react,'react-dom':pkg.devDependencies['react-dom'],
  '@types/react':pkg.devDependencies['@types/react'],'@types/react-dom':pkg.devDependencies['@types/react-dom'],
  typescript:pkg.devDependencies.typescript,
}}));
run([process.env.npm_execpath,'install','--strict-peer-deps','--ignore-scripts','--no-audit','--no-fund'],consumer);
writeFileSync(join(consumer,'smoke.mjs'), `
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ReactiveMarkdownEditor} from 'reactive-md-editor';
import {ReactiveMarkdownCodeEditor} from 'reactive-md-editor/codemirror';
import {insertTemplate} from 'reactive-md-editor/commands';
assert.equal(ReactiveMarkdownEditor,ReactiveMarkdownCodeEditor);
assert.equal(typeof insertTemplate,'function');
assert.ok(renderToStaticMarkup(createElement(ReactiveMarkdownEditor,{value:'hello',onChange(){}})).length);
`);
run(['smoke.mjs'],consumer);
writeFileSync(join(consumer, 'consumer.ts'), `
import { ReactiveMarkdownEditor, type ReactiveMarkdownEditorProps, type ReactiveMarkdownEditorHandle } from 'reactive-md-editor';
import { ReactiveMarkdownCodeEditor } from 'reactive-md-editor/codemirror';
import { insertTemplate } from 'reactive-md-editor/commands';
const props: ReactiveMarkdownEditorProps = {
  analysisBackend: 'v3',
  value: 'hello',
  onChange() {},
  observer: {
    onDiagnostic(diagnostic) {
      const severity: 'error' | 'warning' = diagnostic.severity;
      void severity;
    },
  },
};
export function focusEditor(handle: ReactiveMarkdownEditorHandle) {
  handle.focus({ start: 0, end: 0 });
}
void ReactiveMarkdownEditor;
void ReactiveMarkdownCodeEditor;
void insertTemplate;
void props;
`);
writeFileSync(join(consumer,'tsconfig.json'),JSON.stringify({compilerOptions:{target:'ES2022',module:'NodeNext',moduleResolution:'NodeNext',strict:true,skipLibCheck:false,noEmit:true},include:['consumer.ts']}));
run([join(consumer,'node_modules/typescript/bin/tsc'),'-p','tsconfig.json'],consumer);
// Installing the archive is not enough: a consuming bundler has to discover
// all three workers when the app is deployed below a path prefix.
writeFileSync(join(consumer, 'editor.mjs'), `
import {ReactiveMarkdownEditor} from 'reactive-md-editor';
window.Editor = ReactiveMarkdownEditor;
`);
const bundle = await build({ root: consumer, configFile: false, logLevel: 'error',
  base: '/nested/', publicDir: false, build: { write: false, assetsInlineLimit: 0,
    rolldownOptions: { input: join(consumer, 'editor.mjs') } } });
const assets=readdirSync(join(root,'dist/assets'));
for(const prefix of ['analysis-worker','analysis-v3-worker','completion-worker']) {
  const name=assets.find(file=>file.startsWith(prefix) && file.endsWith('.js'));
  assert.ok(name,`Build is missing the ${prefix} asset`);
  assert.ok(bundle.output.some(entry => entry.fileName.startsWith('assets/' + prefix) && entry.fileName.endsWith('.js')),
    'Vite did not emit the installed ' + prefix + ' asset: ' + bundle.output.map(entry => entry.fileName).join(', '));
  assert.ok(archive.files.some(f=>f.path===`dist/assets/${name}`),`Packed archive is missing the ${prefix} asset`);
  const source=readFileSync(join(root,'dist/assets',name),'utf8');
  assert.equal(source.includes('AGFzbQEAAA'),prefix==='analysis-v3-worker','Only V3 should embed Wasm');
  assert.ok(!/from\s*['"]reactive-md(?:\/[^'"]*)?['"]/.test(source),'Worker still has unresolved package imports');
}
console.log('Packed editor SSR, entry identity, Worker asset and NodeNext declarations passed: '+consumer);
