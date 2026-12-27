import { tr } from '../i18n';
import { useSyncExternalStore } from 'react';
import { record, saveRecord } from '../storage';

const pending = new Set<() => Promise<void>>();

/** Writes at once whatever is still waiting for its turn. */
export const saveNow = (): Promise<unknown> => Promise.all([...pending].map((write) => write()));

// Leaving the page does not lose the last change.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    void saveNow();
  }
});

export class DocStore<T> {
  private past: T[] = [];
  private future: T[] = [];
  private listeners = new Set<() => void>();
  private timer = 0;
  version = 0;
  selection = new Set<string>();

  constructor(public doc: T, private key: string) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  notify(): void {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  /** `quiet` groups a continuous gesture (slider, drag) into the previous history entry. */
  commit(next: T, quiet = false): void {
    if (!quiet) {
      this.past.push(this.doc);
      this.past.splice(0, Math.max(0, this.past.length - 200));
      this.future = [];
    }

    this.doc = next;
    this.save();
    this.notify();
  }

  load(next: T): void {
    this.selection = new Set();
    this.commit(next);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): void {
    const before = this.past.pop();

    if (before) {
      this.future.push(this.doc);
      this.doc = before;
      this.selection = new Set();
      this.save();
      this.notify();
    }
  }

  redo(): void {
    const after = this.future.pop();

    if (after) {
      this.past.push(this.doc);
      this.doc = after;
      this.selection = new Set();
      this.save();
      this.notify();
    }
  }

  select(ids: Iterable<string>): void {
    this.selection = new Set(ids);
    this.notify();
  }

  private save(): void {
    window.clearTimeout(this.timer);
    pending.add(this.write);
    this.timer = window.setTimeout(() => void this.write(), 400);
  }

  private write = (): Promise<void> => {
    window.clearTimeout(this.timer);
    pending.delete(this.write);

    return saveRecord(this.key, this.doc);
  };
}

export function restore<T>(key: string, read: (data: unknown) => T, fallback: () => T): T {
  try {
    const data = record(key);

    return data ? read(data) : fallback();
  } catch {
    return fallback();
  }
}

export function useStore<T>(store: DocStore<T>): T {
  useSyncExternalStore(store.subscribe, () => store.version);

  return store.doc;
}

export function download(name: string, data: string | Blob, type = 'application/json'): void {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: `${type};charset=utf-8` }) : data);
  const hTMLAnchorElement = document.createElement('a');
  hTMLAnchorElement.href = url;
  hTMLAnchorElement.download = name;
  hTMLAnchorElement.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function pickFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      resolve(file ? file.text() : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export const slug = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || tr('project');
