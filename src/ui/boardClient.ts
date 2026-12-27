import { language } from '../i18n';
import type { Extraction } from '../circuit/document';
import { extract, type CircuitDoc } from '../circuit/document';
import { boardInput, MOST_PARTS, type Layout } from '../board/layout';

/** Lays the board out in a worker and keeps the last result. */
export class BoardClient {
  private worker = new Worker(new URL('../board/board.worker.ts', import.meta.url), { type: 'module', name: language() });
  private listeners = new Set<() => void>();
  private key = '';
  layout: Layout | null = null;
  busy = false;
  tooBig = false;
  version = 0;

  constructor() {
    this.worker.onmessage = (messageEvent: MessageEvent<{ key: string; layout: Layout }>) => {
      if (messageEvent.data.key === this.key) {
        this.layout = messageEvent.data.layout;
        this.busy = false;
        this.notify();
      }
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  private notify(): void {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  update(doc: CircuitDoc): void {
    if (!doc.board.on) {
      return;
    }

    if (doc.parts.length > MOST_PARTS * 2) {
      this.reset(true);

      return;
    }

    const ex: Extraction = extract(doc);
    const input = boardInput(doc, ex);

    if (input.parts.length > MOST_PARTS || input.parts.length === 0) {
      this.reset(input.parts.length > 0);

      return;
    }

    const key = JSON.stringify(input);

    if (key !== this.key) {
      this.key = key;
      this.busy = true;
      this.tooBig = false;
      this.worker.postMessage({ key, input });
      this.notify();
    }
  }

  private reset(tooBig: boolean): void {
    if (this.layout || this.tooBig !== tooBig || this.busy) {
      this.key = '';
      this.layout = null;
      this.busy = false;
      this.tooBig = tooBig;
      this.notify();
    }
  }
}
