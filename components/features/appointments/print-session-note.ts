/**
 * Prints a session note, or saves it as PDF through the browser's print
 * dialog. Everything happens in the browser: the note never leaves the
 * expert's device.
 *
 * The note is laid out in a hidden iframe that reuses the app's stylesheets
 * (Tailwind, `prose`, the `.session-note` rules), so the printout looks like
 * the editor without the dialog, toolbar or page around it. The iframe is
 * sandboxed without scripts, so nothing in the note can run.
 */

export type PrintableNote = {
  /** Editor HTML (`editor.getHTML()`). */
  html: string;
  /** Document title; browsers use it as the suggested PDF file name. */
  title: string;
  heading: string;
  meta: string;
  footer: string;
  /** `lang` of the printed page. */
  lang: string;
};

/** Print-only layout, added on top of the app's own styles. */
const PRINT_CSS = `
@page { size: A4; margin: 18mm 16mm; }
html, body { background: #fff !important; color: #111 !important; }
body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.session-note table, .session-note tr, .session-note img, .session-note li { break-inside: avoid; }
.session-note h1, .session-note h2, .session-note h3 { break-after: avoid; }
.session-note a { color: inherit; text-decoration: underline; }
`;

const LOAD_TIMEOUT_MS = 5_000;
const CLEANUP_FALLBACK_MS = 60_000;

/** Resolves once the stylesheet has loaded (or failed, or timed out). */
function whenLoaded(link: HTMLLinkElement): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    setTimeout(done, LOAD_TIMEOUT_MS);
  });
}

function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export async function printSessionNote(note: PrintableNote): Promise<void> {
  const iframe = document.createElement('iframe');
  // Same origin so the page can lay it out and call print(); no scripts.
  iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  Object.assign(iframe.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '0',
    height: '0',
    border: '0',
    visibility: 'hidden',
  });
  document.body.appendChild(iframe);

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    iframe.remove();
  };

  try {
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) throw new Error('Print frame unavailable');

    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    doc.close();

    // Keep the font variables (next/font classes on <html>), not dark mode.
    doc.documentElement.className = document.documentElement.className
      .split(/\s+/)
      .filter((name) => name && name !== 'dark')
      .join(' ');
    doc.documentElement.lang = note.lang;
    doc.title = note.title;

    const stylesheets: Promise<void>[] = [];
    document.querySelectorAll('link[rel="stylesheet"], style').forEach((source) => {
      const copy = doc.importNode(source, true);
      // The copy belongs to the iframe's window, so `instanceof HTMLLinkElement`
      // (this window's class) would never match: check the tag instead.
      if (copy.nodeName === 'LINK') stylesheets.push(whenLoaded(copy as HTMLLinkElement));
      doc.head.appendChild(copy);
    });
    const printStyle = doc.createElement('style');
    printStyle.textContent = PRINT_CSS;
    doc.head.appendChild(printStyle);

    doc.body.className = 'bg-white font-sans text-eleva-neutral-900 antialiased';
    const header = element(doc, 'header', 'mb-6 border-b border-eleva-neutral-200 pb-4');
    header.append(
      element(doc, 'h1', 'text-xl font-semibold', note.heading),
      element(doc, 'p', 'mt-1 text-sm text-eleva-neutral-900/70', note.meta),
    );
    const content = element(doc, 'main', 'session-note prose prose-sm max-w-none');
    // Editor output: serialized by ProseMirror; the sandbox blocks scripts anyway.
    content.innerHTML = note.html;
    const footer = element(
      doc,
      'footer',
      'mt-8 border-t border-eleva-neutral-200 pt-3 text-xs text-eleva-neutral-900/60',
      note.footer,
    );
    doc.body.append(header, content, footer);

    await Promise.all(stylesheets);
    await doc.fonts?.ready;

    win.addEventListener('afterprint', remove, { once: true });
    // Some browsers don't fire afterprint for iframes.
    setTimeout(remove, CLEANUP_FALLBACK_MS);
    win.focus();
    win.print();
  } catch (error) {
    remove();
    throw error;
  }
}
