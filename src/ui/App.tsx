import { CircuitBoard, House } from 'lucide-react';
import { LANGUAGES, language, tr } from '../i18n';
import { saveRecord } from '../storage';
import { lazy, Suspense, useEffect, useState } from 'react';
import { CircuitApp } from './CircuitApp';
import { saveNow } from './store';
import { Tips } from './Tips';

const HouseApp = lazy(() => import('./HouseApp').then((module) => ({ default: module.HouseApp })));

async function change(next: string): Promise<void> {
  await Promise.all([saveRecord('language', next), saveNow()]);
  window.location.reload();
}

export type Module = 'circuits' | 'house';

export function ModuleTabs({ current }: { current: Module }): React.ReactNode {
  return (
    <>
      <nav className="modules" aria-label={tr('Modules')}>
        <a href="#circuits" data-tip={tr('Simulator of analog and digital circuits.')} aria-current={current === 'circuits' ? 'page' : undefined}><CircuitBoard />{tr('Circuits')}</a>
        <a href="#house" data-tip={tr('Plan, wiring, panel and materials of a house.')} aria-current={current === 'house' ? 'page' : undefined}><House />{tr('House')}</a>
      </nav>
      <select className="language" aria-label={tr('Language')} data-tip={tr('Language of the page. It reloads, and the drawings stay.')} value={language()} onChange={(event) => void change(event.target.value)}>
        {LANGUAGES.map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
      </select>
    </>
  );
}

/** `#casa` is the address older links use. */
const read = (): Module => (['#house', '#casa'].includes(window.location.hash) ? 'house' : 'circuits');

export function App(): React.ReactNode {
  const [module, setModule] = useState(read);

  useEffect(() => {
    const follow = (): void => setModule(read());
    window.addEventListener('hashchange', follow);

    return () => window.removeEventListener('hashchange', follow);
  }, []);

  if (module === 'house') {
    return <><Suspense fallback={<p className="empty">{tr('Opening the plan…')}</p>}><HouseApp /></Suspense><Tips /></>;
  }

  return <><CircuitApp /><Tips /></>;
}
