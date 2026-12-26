import { lazy, Suspense, useEffect, useState } from 'react';
import { CircuitApp } from './CircuitApp';
import { Tips } from './Tips';

const HouseApp = lazy(() => import('./HouseApp').then((m) => ({ default: m.HouseApp })));

export type Module = 'circuitos' | 'casa';

export function ModuleTabs({ current }: { current: Module }): React.ReactNode {
  return (
    <nav className="modules" aria-label="Módulos">
      <a href="#circuitos" data-tip="Simulador de circuitos analógicos e digitais." aria-current={current === 'circuitos' ? 'page' : undefined}>Circuitos</a>
      <a href="#casa" data-tip="Planta, elétrica, quadro e materiais de uma casa." aria-current={current === 'casa' ? 'page' : undefined}>Casa</a>
    </nav>
  );
}

const read = (): Module => (window.location.hash === '#casa' ? 'casa' : 'circuitos');

export function App(): React.ReactNode {
  const [module, setModule] = useState(read);

  useEffect(() => {
    const change = (): void => setModule(read());
    window.addEventListener('hashchange', change);

    return () => window.removeEventListener('hashchange', change);
  }, []);

  if (module === 'casa') {
    return <><Suspense fallback={<p className="empty">Abrindo a planta…</p>}><HouseApp /></Suspense><Tips /></>;
  }

  return <><CircuitApp /><Tips /></>;
}
