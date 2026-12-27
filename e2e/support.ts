import { expect, test as base, type Locator, type Page } from '@playwright/test';

/** Every test fails on a page error, on a console error and on any request that leaves the machine. */
export const test = base.extend<{ guard: void }>({
  guard: [async ({ page }, use) => {
    const faults: string[] = [];
    page.on('pageerror', (e) => faults.push(e.message));
    page.on('console', (m) => m.type() === 'error' && faults.push(m.text()));
    page.on('request', (r) => /^(http:\/\/127\.0\.0\.1[:/]|data:|blob:)/.test(r.url()) || faults.push(`request to ${r.url()}`));
    await use();
    expect(faults).toEqual([]);
  }, { auto: true }],
});

export { expect };

/** Opens one of the ready-made documents. */
export async function example(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: 'Exemplos', exact: true }).click();
  await page.locator('.examples').getByRole('button', { name: title, exact: true }).click();
}

/** Reads one record of the browser database, or writes it when `value` is given. */
export function stored<T>(page: Page, key: string, value?: unknown): Promise<T> {
  return page.evaluate(([k, v]) => new Promise<T>((resolve, reject) => {
    const opening = indexedDB.open('electrical-lab', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('records');
    opening.onerror = () => reject(opening.error!);
    opening.onsuccess = () => {
      const work = opening.result.transaction('records', v === undefined ? 'readonly' : 'readwrite');
      const request = v === undefined ? work.objectStore('records').get(k as string) : work.objectStore('records').put(v, k as string);
      work.oncomplete = () => {
        opening.result.close();
        resolve(request.result as T);
      };
    };
  }), [key, value] as const);
}

export interface SavedHouse {
  name: string;
  floors: string[];
  settings: Record<string, string | number>;
  walls: { id: string; x1: number; y1: number; x2: number; y2: number; floor: number }[];
  openings: { id: string; kind: string; width: number }[];
  rooms: { id: string; name: string }[];
  devices: { id: string; kind: string; name: string; feed: string; from: string; place: string; height: number; link: string; controls: string[]; wires?: Record<string, boolean>; sheet?: string }[];
  items: { id: string; type: string; plug: string; turn: number }[];
  sheets: { id: string; name: string; hidden: boolean; locked: boolean }[];
}

/** What the browser keeps of the house. It is written a little after each change, so poll it. */
export const savedHouse = (page: Page): Promise<SavedHouse> => stored<SavedHouse>(page, 'house');

export async function openHouse(page: Page, title = 'Casa térrea de 63 m²'): Promise<SavedHouse> {
  await page.goto('/#house');
  await example(page, title);
  await expect.poll(async () => (await savedHouse(page))?.devices.length ?? 0).toBeGreaterThan(10);

  return savedHouse(page);
}

export const mark = (page: Page, id: string): Locator => page.locator(`.plan [data-id="${id}"]`);

/** Where a click reaches a point of the plan, as near its middle as possible: neighbours may cover part of it, and the letter beside it changes size with the font. */
export async function spot(page: Page, id: string): Promise<[number, number]> {
  // Not `toBeVisible`: the box of a horizontal wall has no height.
  await expect(mark(page, id).first()).toBeAttached();
  const found = await mark(page, id).first().evaluate((el, name) => {
    const r = el.getBoundingClientRect();
    const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2];
    const steps = Array.from({ length: 21 }, (_, k) => k / 20);
    const inside = steps.flatMap((u) => steps.map((v): [number, number] => [r.x + r.width * u, r.y + r.height * v])).concat([[cx, cy]]);

    return inside
      .filter(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-id]')?.getAttribute('data-id') === name)
      .sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy))[0];
  }, id);
  expect(found, `${id} can be reached`).toBeTruthy();

  return found!;
}

export async function pick(page: Page, id: string): Promise<void> {
  await page.mouse.click(...await spot(page, id));
  await expect(page.locator('.inspector h2').first()).toContainText(id);
}

export async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 5 });
  await page.mouse.up();
}

/** A select of the side panel, by the start of its label. */
export const choice = (page: Page, label: string): Locator => page.locator('.inspector label').filter({ hasText: new RegExp(`^${label}`) }).locator('select');
