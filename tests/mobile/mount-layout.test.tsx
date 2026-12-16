/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReactiveMarkdownCodeEditor } from '../../src/codemirror/ReactiveMarkdownCodeEditor';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

it('uses the first native resize notification instead of flushing editor layout on mount', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const callbacks = new Map<Element, () => void>();
  let width = 610;
  let measured = 0;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe(node: Element) { callbacks.set(node, this.callback); }
    unobserve(node: Element) { callbacks.delete(node); }
    disconnect() { for (const [node, callback] of callbacks) if (this.callback === callback) callbacks.delete(node); }
  });
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-toolbar-item')) measured++;
    return [] as unknown as DOMRectList;
  });
  const getWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    if (!this.classList.contains('editor-frame')) return 0;
    measured++;
    return width;
  });
  try {
    act(() => root.render(<ReactiveMarkdownCodeEditor value="Body" onChange={() => {}}
      preview={<p>Preview</p>} analysis={null} viewMode="split" authoring={false} />));
    const frame = host.querySelector('.editor-frame')!;
    expect(measured).toBe(0);
    act(() => callbacks.get(frame)!());
    expect(frame.getAttribute('data-editor-view')).toBe('edit');
    width = 1100;
    act(() => callbacks.get(frame)!());
    expect(frame.getAttribute('data-editor-view')).toBe('split');
    act(() => root.unmount());
    expect(callbacks.has(frame)).toBe(false);
  } finally {
    rects.mockRestore();
    getWidth.mockRestore();
    vi.unstubAllGlobals();
    host.remove();
  }
});

it.each([[600, 'edit'], [1100, 'split']] as const)(
  'resolves the %i px frame before attaching CodeMirror',
  (width, expected) => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const reads: boolean[] = [];
    const toolbarReads: boolean[] = [];
    const rects = vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      if (this.hasAttribute('data-toolbar-item')) toolbarReads.push(!!host.querySelector('.cm-content'));
      return [] as unknown as DOMRectList;
    });
    const getWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      if (!this.classList.contains('editor-frame')) return 0;
      reads.push(!!this.querySelector('.cm-content'));
      return width;
    });
    try {
      act(() => root.render(<ReactiveMarkdownCodeEditor value="Hello 🌏!" onChange={() => {}}
        preview={<p>Preview</p>} analysis={null} viewMode="split" authoring={false} />));
      expect(host.querySelector('.editor-frame')?.getAttribute('data-editor-view')).toBe(expected);
      expect(host.querySelector('.cm-content')?.textContent).toContain('Hello 🌏!');
      expect(host.querySelector('.editor-status-count')?.textContent).toContain('8');
      expect(reads[0]).toBe(false);
      expect(toolbarReads).not.toContain(true);
    } finally {
      rects.mockRestore();
      getWidth.mockRestore();
      act(() => root.unmount());
      host.remove();
    }
  },
);