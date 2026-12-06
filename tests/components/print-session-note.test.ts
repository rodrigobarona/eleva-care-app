import { printSessionNote } from '@/components/features/appointments/print-session-note';

describe('printSessionNote', () => {
  afterEach(() => {
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());
    document.head.innerHTML = '';
  });

  it('lays the note out in a script-free frame and opens the print dialog', async () => {
    const style = document.createElement('style');
    style.textContent = '.prose { color: red; }';
    document.head.appendChild(style);

    const print = jest.fn();
    const appendChild = document.body.appendChild.bind(document.body);
    // jsdom has no print dialog: stub print() on the frame once it exists.
    const stubPrint = <T extends Node>(node: T): T => {
      const result = appendChild(node);
      if (node instanceof HTMLIFrameElement && node.contentWindow) {
        node.contentWindow.print = print;
      }
      return result;
    };
    jest.spyOn(document.body, 'appendChild').mockImplementation(stubPrint as never);

    await printSessionNote({
      html: '<h2>Plan</h2><p>Breathing <mark>exercises</mark></p>',
      title: 'Session notes · Ana',
      heading: 'Session notes · <b>Ana</b>',
      meta: 'Session on 6 Dec 2026 · ana@example.com',
      footer: 'Confidential.',
      lang: 'en',
    });

    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame!.getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
    const doc = frame!.contentDocument!;
    expect(doc.title).toBe('Session notes · Ana');
    expect(doc.documentElement.lang).toBe('en');
    // Header text is text, never HTML.
    expect(doc.querySelector('h1')!.textContent).toBe('Session notes · <b>Ana</b>');
    expect(doc.querySelector('h1 b')).toBeNull();
    expect(doc.querySelector('main.session-note h2')!.textContent).toBe('Plan');
    expect(doc.querySelector('main.session-note mark')!.textContent).toBe('exercises');
    // The app's styles are copied in, plus the print layout.
    expect(doc.head.textContent).toContain('.prose { color: red; }');
    expect(doc.head.textContent).toContain('@page');
    expect(print).toHaveBeenCalledTimes(1);

    jest.restoreAllMocks();
  });
});
