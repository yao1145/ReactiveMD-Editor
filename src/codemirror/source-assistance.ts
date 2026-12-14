import {acceptCompletion, autocompletion, completionKeymap, completionStatus, pickedCompletion, type Completion, type CompletionResult, type CompletionSection, type CompletionSource} from '@codemirror/autocomplete';
import {isolateHistory} from '@codemirror/commands';
import {Prec, StateEffect, StateField, type StateEffectType, type EditorState} from '@codemirror/state';
import {activateHover, closeHoverTooltip, hoverTooltip, keymap, showTooltip, type Tooltip, type EditorView} from '@codemirror/view';
import {createLocalAuthoringLookup, type AuthorAnalysis, type AuthorSignatureHelp, type LocalCompileOptions, type LocalTagAuthoring} from 'reactive-md/authoring';
import {localSignatureAt} from '../authoring/language-services';
import type {EditorLocale} from '../contracts/types';
import {AUTHORING_COPY} from '../localization/source-authoring-copy';
import {isSourceRange,type SourceCoordinates} from './source-coordinates';
import {completionWorkerThreshold,createCompletionQuery} from './completion-query';

interface AssistanceOptions {
  locale: EditorLocale;
  compileOptions?: LocalCompileOptions;
  coordinates(state: EditorState): SourceCoordinates;
  analysis(source: string): AuthorAnalysis | undefined;
  analysisChanged: StateEffectType<null>;
}

function applyText(text: string, suffix: string, current: (view:EditorView)=>boolean, cursorOffset?:number): Completion['apply'] {
  return (view, completion, from, to) => {
    if (view.state.readOnly || view.compositionStarted || !current(view)) return;
    const end = view.state.sliceDoc(to, to + suffix.length) === suffix ? to + suffix.length : to;
    const insert = text.replace(/\r\n|\r/g, '\n');
    view.dispatch({
      changes: {from, to: end, insert},
      selection: {anchor: from + (cursorOffset ?? insert.length)},
      annotations: [pickedCompletion.of(completion), isolateHistory.of('full')],
      userEvent: 'input.complete',
      scrollIntoView: true,
    });
  };
}

function signatureHelp(doc:Document, help:AuthorSignatureHelp, locale:EditorLocale):HTMLElement {
  const {declaration:fn,activeParameter} = help;
  const copy = AUTHORING_COPY[locale];
  const dom = doc.createElement('div');
  dom.className = 'rmd-function-signature';
  dom.setAttribute('role','status');
  const code = doc.createElement('code');
  code.append(fn.name + '(');
  fn.parameters.forEach((parameter,i) => {
    if (i) code.append(', ');
    const token = doc.createElement(i === activeParameter ? 'strong' : 'span');
    token.textContent = parameter.name + ': ' + parameter.kind;
    code.append(token);
  });
  code.append('): ' + fn.result);
  const detail = doc.createElement('div');
  const notes = [copy.hostFunction + ' · v' + fn.version];
  if (activeParameter !== null) notes.push(copy.parameter(activeParameter + 1, fn.parameters.length));
  if (fn.dependencies.length) notes.push(copy.captures + ': ' + fn.dependencies.join(', '));
  detail.textContent = notes.join(' · ');
  dom.append(code,detail);
  return dom;
}

// Skip a full authoring parse for ordinary prose during automatic completion.
// Explicit completion can also query long multiline tags and expressions.
function nearAuthoringSyntax(text: string): boolean {
  if (text.lastIndexOf('{{') > text.lastIndexOf('}}')) return true;
  const tag = text.lastIndexOf('<');
  if (tag < 0) return false;
  let quote = '';
  for (const char of text.slice(tag + 1)) {
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return false;
  }
  return true;
}

function componentHelp(doc: Document, tag: LocalTagAuthoring, locale: EditorLocale): HTMLElement {
  const copy = AUTHORING_COPY[locale];
  const dom = doc.createElement('div');
  dom.className = 'rmd-component-hover';
  const header = doc.createElement('header');
  const heading = doc.createElement('div');
  heading.className = 'rmd-component-hover-title';
  const tagName = doc.createElement('code');
  tagName.textContent = `<${tag.name}>`;
  heading.append(tagName);
  if (tag.title !== tag.name) {
    const title = doc.createElement('strong');
    title.textContent = tag.title;
    heading.append(title);
  }
  header.append(heading);
  if (tag.description) {
    const description = doc.createElement('p');
    description.textContent = tag.description;
    header.append(description);
  }
  dom.append(header);
  const props = Object.values(tag.props);
  for (const required of [true, false]) {
    const entries = props.filter(prop => prop.required === required);
    if (!entries.length) continue;
    const section = doc.createElement('section');
    if (required) section.className = 'rmd-required-attributes';
    const label = doc.createElement('h4');
    label.textContent = required ? copy.requiredAttributes : copy.optionalAttributes;
    const list = doc.createElement('dl');
    for (const prop of entries) {
      const row = doc.createElement('div');
      row.className = 'rmd-component-hover-attribute';
      const term = doc.createElement('dt');
      const name = doc.createElement('code');
      name.textContent = prop.name;
      term.append(name);
      const detail = doc.createElement('dd');
      const parts = [prop.values?.join(' | ') || copy.typeNames[prop.kind] || prop.kind];
      if (prop.defaultValue !== undefined) parts.push(copy.attributeDefault(JSON.stringify(prop.defaultValue)));
      if (prop.dynamic) parts.push(copy.dynamicAttribute);
      detail.textContent = parts.join(' · ');
      if (prop.description) {
        const description = doc.createElement('div');
        description.textContent = prop.description;
        detail.append(description);
      }
      row.append(term, detail);
      list.append(row);
    }
    section.append(label, list);
    dom.append(section);
  }
  return dom;
}

interface QueryScope {
  aborted: boolean;
}

export function createSourceAssistance(options: AssistanceOptions) {
  const {compileOptions, locale, coordinates, analysis} = options;
  const copy = AUTHORING_COPY[locale];
  const requiredAttributes: CompletionSection = {name: copy.requiredAttributes, rank: 0};
  const optionalAttributes: CompletionSection = {name: copy.optionalAttributes, rank: 1};
  let lookup: ReturnType<typeof createLocalAuthoringLookup> | undefined;
  let currentTheme: string | undefined;
  const query = createCompletionQuery();
  let generation = 0;
  const cancel = () => { generation++; query.cancel(); };
  const reset = () => { generation++; query.destroy(); };
  const components = (theme?: string) => {
    if (!lookup || theme !== currentTheme) {
      lookup = createLocalAuthoringLookup(compileOptions, locale, theme);
      currentTheme = theme;
    }
    return lookup;
  };

  function suggestions(state: EditorState, pos: number, explicit: boolean, scope?: QueryScope): CompletionResult | null | Promise<CompletionResult | null> {
    if (state.readOnly || state.selection.ranges.length !== 1 || !state.selection.main.empty) return null;
    const model = coordinates(state);
    const requestGeneration = generation;
    const current = (view:EditorView) => generation === requestGeneration && coordinates(view.state) === model;
    const stale = () => generation !== requestGeneration || scope?.aborted;
    const offset = model.toSource(pos);
    const {source} = model;
    const line = state.doc.lineAt(pos);
    const shorthand = pos === line.to && /^([ \t]*)([a-z][a-z0-9-]{1,})$/.exec(line.text);
    if (shorthand) {
      const [, indent, prefix] = shorthand;
      const tags = components().tags.filter(tag => tag.insertText && tag.name.startsWith(prefix));
      if (tags.length) {
        const from = line.from + indent.length;
        const rawFrom = model.toSource(from);
        // Let the engine determine whether a tag would be active here, including
        // inside code, comments, math, and raw component bodies.
        const active = query.run(source.slice(0, rawFrom) + '<' + source.slice(rawFrom), offset + 1, compileOptions, scope);
        const build = (items: Awaited<typeof active>) => {
          const names = new Set(items.filter(item => item.kind === 'tag').map(item => item.label));
          const completions = tags.filter(tag => names.has(tag.name)).map(tag => ({
            label: tag.name,
            detail: tag.title === tag.name ? undefined : tag.title,
            apply: applyText(tag.insertText.replace(/\n/g, `\n${indent}`), '', current),
          }));
          return completions.length ? {from, options: completions} : null;
        };
        return active instanceof Promise
          ? active.then(items => stale() ? null : build(items) ?? regular())
          : build(active) ?? regular();
      }
    }
    return regular();

    function regular() {
      if (!explicit && !nearAuthoringSyntax(source.slice(Math.max(0, offset - 512), offset))) return null;
      const result = query.run(source, offset, compileOptions, scope);
      const build = (all: Awaited<typeof result>): CompletionResult | null => {
        if (stale()) return null;
        const items = all.filter(item => isSourceRange(source, item.range)
          && item.range.start <= offset && item.range.end >= offset
          && item.insertText !== source.slice(item.range.start, offset));
        if (!items.length) return null;
        return {
          from: model.toView(items[0].range.start),
          options: items.map(item => {
            const completion: Completion = {
              label: item.label,
              detail: item.kind === 'function' ? item.detail : copy.kinds[item.kind],
              apply: applyText(item.insertText, model.text.slice(pos, model.toView(item.range.end)), current, item.cursorOffset),
            };
            if (item.kind === 'attribute') {
              // Macro parameters and output bindings have no schema kind.
              if (item.detail === 'required' || item.detail === 'optional output') {
                completion.section = item.detail === 'required' ? requiredAttributes : optionalAttributes;
              } else {
                const match = /^([a-z-]+)(, required)?$/.exec(item.detail ?? '');
                if (match) {
                  completion.section = match[2] ? requiredAttributes : optionalAttributes;
                  completion.detail = copy.typeNames[match[1]] ?? match[1];
                }
              }
            }
            return completion;
          }),
        };
      };
      return result instanceof Promise ? result.then(build) : build(result);
    }
  }

  const source: CompletionSource = context => {
    const {state,pos,explicit,view} = context;
    if (view?.compositionStarted) return null;
    const result = suggestions(state,pos,explicit,context);
    if (result instanceof Promise) context.addEventListener('abort',()=>query.cancel(context),{onDocChange:true});
    return result;
  };
  const completion = autocompletion({
    override: [source], filterStrict: true, icons: false, interactionDelay: 0, defaultKeymap: false,
    tooltipClass: () => 'rmd-source-completions',
  });
  const completionKeys = Prec.highest(keymap.of(completionKeymap.filter(binding => binding.key !== 'Enter')));

  const dismissSignature = StateEffect.define<null>();
  // Reuse the Worker index. A caret move must not recompile a document or
  // run a second parser in CodeMirror, including during unfinished calls.
  const signature = StateField.define<Tooltip|null>({
    create: () => null,
    update(previous,tr) {
      if (tr.docChanged || tr.effects.some(e=>e.is(dismissSignature))) return null;
      if (!tr.selection && !tr.effects.some(e=>e.is(options.analysisChanged))) return previous;
      const selection = tr.newSelection;
      if (selection.ranges.length !== 1 || !selection.main.empty) return null;
      const model = coordinates(tr.startState);
      const current = analysis(model.source);
      if (!current?.functions) return null;
      const pos = selection.main.head;
      const help = localSignatureAt(current, model.toSource(pos));
      if (!help) return null;
      return {pos, above:true, create:view=>({dom:signatureHelp(view.dom.ownerDocument,help,locale)})};
    },
    provide: field => showTooltip.from(field),
  });

  function tagAt(state: EditorState, pos: number, side: -1 | 1) {
    const model = coordinates(state);
    const offset = model.toSource(pos);
    const current = analysis(model.source);
    const token = current?.tokens.find(({kind, range}) => kind === 'tag'
      && (range.start < offset || (range.start === offset && side > 0))
      && (offset < range.end || (offset === range.end && side < 0)));
    if (!token) return null;
    const tag = components(current?.theme).tag(model.source.slice(token.range.start, token.range.end).toLowerCase());
    return tag ? {tag, pos: model.toView(token.range.start), end: model.toView(token.range.end)} : null;
  }

  const hover = hoverTooltip((view, pos, side) => {
    const target = tagAt(view.state, pos, side);
    if (!target) return null;
    return {
      pos: target.pos, end: target.end, above: true,
      create: () => ({dom: componentHelp(view.dom.ownerDocument, target.tag, locale)}),
    };
  }, {hideOnChange: true});

  return {
    extension: [completion, completionKeys, hover, signature],
    cancel, reset, destroy: reset,
    accept(view: EditorView) {
      if (view.compositionStarted || view.state.readOnly) return false;
      if (acceptCompletion(view)) return true;
      if (completionStatus(view.state) !== 'pending') return false;
      if (coordinates(view.state).source.length >= completionWorkerThreshold - 1) return false;
      // A quick Tab can arrive before the popup is drawn. Accept only an
      // unambiguous match so the keyboard never chooses from a hidden list.
      const pos = view.state.selection.main.head;
      const result = suggestions(view.state, pos, false);
      if (!result || result instanceof Promise || result.options.length !== 1) return false;
      const [match] = result.options;
      if (typeof match.apply !== 'function') return false;
      match.apply(view, match, result.from, pos);
      return true;
    },
    showHelp(view: EditorView) {
      const pos = view.state.selection.main.head;
      const side = tagAt(view.state, pos, 1) ? 1 : tagAt(view.state, pos, -1) ? -1 : null;
      if (side === null) return false;
      activateHover(view, pos, side, {tooltip: hover, until: tr => tr.docChanged || !!tr.selection});
      return true;
    },
    dismissHelp(view: EditorView) {
      if (view.state.field(signature, false)) {
        view.dispatch({effects:dismissSignature.of(null)});
        return true;
      }
      if (!view.state.field(hover.active, false)?.length) return false;
      view.dispatch({effects: closeHoverTooltip(hover)});
      return true;
    },
  };
}
