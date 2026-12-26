import { useSyncExternalStore } from 'react';

const pictures = new Map<string, string>();
const listeners = new Set<() => void>();
let asked = false;

function subscribe(f: () => void): () => void {
  listeners.add(f);

  if (!asked) {
    asked = true;
    // Without WebGL the menu simply stays with the names.
    void import('./thumbs').then(({ drawThumbs }) => drawThumbs((batch) => {
      batch.forEach(([name, url]) => pictures.set(name, url));
      listeners.forEach((g) => g());
    })).catch(() => undefined);
  }

  return () => listeners.delete(f);
}

/** Picture of a piece of furniture or appliance, taken from its 3D model. */
export function ModelIcon({ name }: { name: string }): React.ReactNode {
  const url = useSyncExternalStore(subscribe, () => pictures.get(name));

  return <span className="icon" aria-hidden="true">{url && <img src={url} alt="" draggable={false} />}</span>;
}

const outlet = (dots: number, wall: React.ReactNode): React.ReactNode => <>{wall}<path d="M14 9V23L25 16Z" fill={dots === 2 ? 'currentColor' : 'none'} />{dots === 1 && <path d="M14 16V23L25 16Z" fill="currentColor" />}</>;
const WALL = <path d="M9 5V27M9 16H14" />;
/** Drawn like the symbols of the plan. */
const DRAWN = {
  select: <path d="M10 6V25L15 20L18 27L21 25.500L18 19H25Z" />,
  wall: <path d="M5 25V9H27M9 25V13H27M5 25H9M27 9V13" />,
  door: <><path d="M4 24H9M25 24H29" strokeWidth="4" /><path d="M9 24V8" /><path d="M9 8A16 16 0 0 1 25 24" strokeDasharray="3 2.500" /></>,
  window: <path d="M4 12H28V20H4ZM4 16H28" />,
  gap: <><path d="M4 16H9M23 16H28" strokeWidth="6" /><path d="M9 13H23M9 19H23" strokeDasharray="3 2.500" /></>,
  room: <><path d="M5 7H27V25H5Z" /><path d="M11 13H21M16 13V21" /></>,
  measure: <path d="M4 12H28V20H4ZM9 12V16M14 12V17M19 12V16M24 12V17" />,
  link: <><circle cx="8" cy="23" r="3.5" /><circle cx="24" cy="9" r="3.5" /><path d="M10.500 20.500C15 16 14 10 20.500 9" /></>,
  unlink: <><circle cx="8" cy="23" r="3.5" /><circle cx="24" cy="9" r="3.5" /><path d="M10.500 20.500L13 18M19 13L21.500 11M11 10L21 22M21 10L11 22" /></>,
  board: <><path d="M9 5H23V27H9Z" /><path d="M9 5H23L9 27Z" fill="currentColor" /></>,
  light: <><circle cx="16" cy="16" r="10" /><path d="M9 9L23 23M23 9L9 23" /></>,
  sconce: <><path d="M9 5V27" /><path d="M9 8A8 8 0 0 1 9 24Z" fill="currentColor" /></>,
  switch: <><path d="M7 5V27M7 16H14" /><circle cx="19" cy="16" r="5" /></>,
  low: outlet(0, WALL),
  middle: outlet(1, WALL),
  high: outlet(2, WALL),
  ceiling: <><circle cx="16" cy="16" r="11" /><path d="M10 21H22L16 10Z" /></>,
  floor: <><path d="M6 6H26V26H6Z" /><path d="M10 21H22L16 10Z" /></>,
  paint: <path d="M6 7H23V13H6ZM23 10H27V17H16V20M14 20H18V28H14Z" />,
  bucket: <><path d="M7 12H25L23 27H9Z" /><path d="M8 12A8 7 0 0 1 24 12" /></>,
  tile: <path d="M5 5H27V27H5ZM16 5V27M5 16H27" />,
};
export type IconName = keyof typeof DRAWN;

export function Icon({ name }: { name: IconName }): React.ReactNode {
  return <span className="icon" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">{DRAWN[name]}</svg></span>;
}
