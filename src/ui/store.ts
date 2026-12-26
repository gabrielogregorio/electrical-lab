import { useSyncExternalStore } from 'react';

/** Document with undo, autosave and subscribers. */
export class DocStore<T> {
  private past: T[] = [];
  private future: T[] = [];
  private listeners = new Set<() => void>();
  private timer = 0;
  version = 0;
  selection = new Set<string>();

  constructor(public doc: T, private key: string) {}

  subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);

    return () => this.listeners.delete(f);
  };

  notify(): void {
    this.version += 1;
    this.listeners.forEach((f) => f());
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
    this.timer = window.setTimeout(() => {
      try {
        localStorage.setItem(this.key, JSON.stringify(this.doc));
      } catch {
        // Storage full or blocked: the file on disk is still the safe copy.
      }
    }, 400);
  }
}

export function restore<T>(key: string, read: (data: unknown) => T, fallback: () => T): T {
  try {
    const text = localStorage.getItem(key);

    return text ? read(JSON.parse(text)) : fallback();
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
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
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

export const slug = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'projeto';
