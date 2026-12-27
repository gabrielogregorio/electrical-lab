import { Box, ChevronDown, ChevronUp, FileCode, FileImage, FileJson, FileSpreadsheet, Printer, X, type LucideIcon } from 'lucide-react';
import { tr } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { formatValue, parseValue } from '../circuit/units';

/** Text field that understands 4k7, 10u, 2,2M. Commits on Enter or when it loses focus. */
export function ValueField({ label, value, unit, onChange, min, max, tip }: { tip?: string; label: string; value: number; unit?: string; onChange: (v: number) => void; min?: number; max?: number }): React.ReactNode {
  const shown = formatValue(value, '', 6).replace(/\s/g, '');
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);

  useEffect(() => {
    setText(shown);
    setBad(false);
  }, [shown]);

  const commit = (): void => {
    const v = parseValue(text);
    const wrong = !Number.isFinite(v) || (min !== undefined && v < min) || (max !== undefined && v > max);
    setBad(wrong);

    if (!wrong && text !== shown) {
      onChange(v);
    }
  };

  return (
    <label className={bad ? 'field bad' : 'field'} data-tip={tip}>
      <span>{label}</span>
      <span className="input">
        <input value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} spellCheck={false} aria-invalid={bad} />
        {unit && <em>{unit}</em>}
      </span>
      {bad && <small>{tr('Invalid value. Examples: 4k7, 10u, 2.2M')}</small>}
    </label>
  );
}

export function TextField({ label, value, onChange, area, tip }: { tip?: string; label: string; value: string; onChange: (v: string) => void; area?: boolean }): React.ReactNode {
  const [text, setText] = useState(value);

  useEffect(() => setText(value), [value]);

  const commit = (): void => {
    if (text !== value) {
      onChange(text);
    }
  };

  return (
    <label className="field" data-tip={tip}>
      <span>{label}</span>
      {area ? <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} spellCheck={false} /> : <input value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />}
    </label>
  );
}

export function SelectField({ label, value, options, onChange, tip }: { tip?: string; label: string; value: string; options: [string, string][]; onChange: (v: string) => void }): React.ReactNode {
  return (
    <label className="field" data-tip={tip}>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
}

/** With an icon it looks like a button that stays pressed. It is still a checkbox. */
export function CheckField({ label, value, onChange, tip, icon: Mark }: { tip?: string; label: string; value: boolean; onChange: (v: boolean) => void; icon?: LucideIcon }): React.ReactNode {
  return (
    <label className={Mark ? 'check chip' : 'check'} data-tip={tip}>
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      {Mark && <Mark />}
      <span>{label}</span>
    </label>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }): React.ReactNode {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current!;
    // A click on the backdrop lands on the dialog itself. Keyboards have Esc and the button.
    const outside = (e: MouseEvent): void => {
      if (e.target === dialog) {
        dialog.close();
      }
    };
    dialog.showModal();
    dialog.addEventListener('click', outside);

    return () => dialog.removeEventListener('click', outside);
  }, []);

  return (
    <dialog ref={ref} className={wide ? 'wide' : undefined} onClose={onClose}>
      <div className="sheet">
        <header>
          <h2>{title}</h2>
          <button type="button" onClick={() => ref.current?.close()}><X />{tr('Close')}</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export interface KeyRow {
  keys: string;
  label: string;
  icon: LucideIcon;
  /** The whole explanation, when the label is a short form of it. */
  tip?: string;
  /** With it, the row is a button. Without it, a mouse gesture. */
  run?: () => void;
}

/** Every control of the screen: mouse gestures on one band, actions that can also be clicked on the other. */
export function KeyBar({ rows, open, onToggle }: { rows: KeyRow[]; open: boolean; onToggle: () => void }): React.ReactNode {
  const Chevron = open ? ChevronDown : ChevronUp;

  return (
    <footer className={open ? 'keys' : 'keys closed'}>
      {open && (
        <>
          <ul className="gestures" aria-label={tr('Mouse')}>
            {rows.filter((r) => !r.run).map(({ keys, label, icon: Mark, tip }) => <li key={keys} data-tip={tip}><Mark /><span>{label}<small>{keys}</small></span></li>)}
          </ul>
          <ul className="actions" aria-label={tr('Shortcuts')}>
            {rows.filter((r) => r.run).map(({ keys, label, icon: Mark, tip, run }) => <li key={keys}><button type="button" data-tip={tip} onClick={run}><Mark />{label} <kbd>{keys}</kbd></button></li>)}
          </ul>
        </>
      )}
      <button type="button" className="toggle" onClick={onToggle} aria-expanded={open}><Chevron />{open ? tr('Hide controls') : tr('Show controls')} <kbd>H</kbd></button>
    </footer>
  );
}

export interface ExportRow {
  label: string;
  text: string;
  run: () => void | Promise<void>;
}

const FILES: [RegExp, LucideIcon][] = [[/CSV/, FileSpreadsheet], [/PNG|SVG/, FileImage], [/GLB/, Box], [/JSON/, FileJson], [/PDF/, Printer]];

function FileIcon({ label }: { label: string }): React.ReactNode {
  const Mark = FILES.find(([kind]) => kind.test(label))?.[1] ?? FileCode;

  return <Mark />;
}

/** Every file the module can write, with what each one is for. */
export function ExportDialog({ rows, onClose }: { rows: ExportRow[]; onClose: () => void }): React.ReactNode {
  const [state, setState] = useState('');

  return (
    <Dialog title={tr('Export')} onClose={onClose}>
      <ul className="exports">
        {rows.map((r) => (
          <li key={r.label}>
            <button type="button" onClick={() => void (async () => {
              setState(tr('Making {0}…', r.label));

              try {
                await r.run();
                setState(tr('{0}: ready.', r.label));
              } catch (e) {
                setState(`${r.label}: ${(e as Error).message}`);
              }
            })()}><FileIcon label={r.label} />{r.label}</button>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <p role="status">{state || tr('The file goes to the downloads folder. Nothing leaves the computer.')}</p>
    </Dialog>
  );
}

export function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement;

  return /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && (t as HTMLInputElement).type !== 'checkbox' && (t as HTMLInputElement).type !== 'range';
}

const plain = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Every word typed has to show up, in any order, with or without accents. */
export function matches(query: string, text: string): boolean {
  const where = plain(text);

  return plain(query).split(/\s+/).every((word) => where.includes(word));
}

/** Search at the top of a menu. Esc clears it. */
export function MenuFilter({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }): React.ReactNode {
  return (
    <input type="search" placeholder={label} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => {
      if (e.key === 'Escape') {
        onChange('');
        e.currentTarget.blur();
      }
    }} />
  );
}
