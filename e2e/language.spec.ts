import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, stored, test, type SavedHouse } from './support';

const PORTUGUESE = /[ãõçáéíóúâêô]|\b(não|com|sem|para|uma|tomada|disjuntor|quadro|peça|fio|casa|abrir|salvar)\b/i;

const open = (page: Page, title: string): Promise<void> => page.getByRole('button', { name: 'Examples', exact: true }).click().then(() => page.locator('.examples').getByRole('button', { name: title, exact: true }).click());

/** Everything a person can read or hear, tips included. Names of cities and of the other language stay as they are. */
async function portuguese(page: Page): Promise<string[]> {
  const texts = await page.evaluate(() => {
    const found: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);

    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node instanceof Element) {
        found.push(...['data-tip', 'aria-label', 'title', 'placeholder', 'alt'].map((first) => node.getAttribute(first) ?? ''));
      } else if (!node.parentElement?.closest('script, style, .language')) {
        found.push(node.textContent ?? '');
      }
    }

    return found;
  });

  return [...new Set(texts)].filter((time) => PORTUGUESE.test(time.replace(/São Paulo|Brasília/g, '')));
}

test.describe('a browser in English', () => {
  test.use({ locale: 'en-US' });

  test('shows circuits in English, decimal point included', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle('Electrical Lab');
    await open(page, 'Blinker with a 555');
    expect(await portuguese(page)).toEqual([]);

    for (const name of ['Examples', 'Export', 'Truth table']) {
      await page.getByRole('button', { name, exact: true }).click();
      expect(await portuguese(page), name).toEqual([]);
      await page.keyboard.press('Escape');
    }

    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations.map((result) => result.id)).toEqual([]);
  });

  test('shows every view of the house in English', async ({ page }) => {
    await page.goto('/#house');
    await page.getByRole('button', { name: 'Examples', exact: true }).click();
    await page.locator('.examples button').first().click();
    const views = page.locator('.views [role=tab]');
    await expect(views.first()).toBeVisible();

    for (let index = 0; index < await views.count(); index += 1) {
      await views.nth(index).click();
      await expect(views.nth(index)).toHaveAttribute('aria-selected', 'true');
      expect(await portuguese(page), await views.nth(index).innerText()).toEqual([]);
    }

    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations.map((result) => result.id)).toEqual([]);
  });

  test('keeps the drawing when the language changes, and remembers the choice', async ({ page }) => {
    await page.goto('/#house');
    await page.getByRole('button', { name: 'Examples', exact: true }).click();
    await page.locator('.examples button').first().click();
    await expect.poll(async () => (await stored<SavedHouse>(page, 'house'))?.devices.length ?? 0).toBeGreaterThan(10);
    const before = await stored<SavedHouse>(page, 'house');
    await page.getByLabel('Language', { exact: true }).selectOption('pt-BR');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
    await expect(page.getByRole('button', { name: 'Exemplos', exact: true })).toBeVisible();
    expect(await stored(page, 'house')).toEqual(before);
    await page.reload();
    await expect(page.getByLabel('Idioma', { exact: true })).toHaveValue('pt-BR');
  });

  for (const width of [390, 1024, 1366]) {
    test(`fits a screen of ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });

      for (const hash of ['circuits', 'house']) {
        await page.goto(`/#${hash}`);
        await expect(page.locator('.top h1')).toBeVisible();
        await expect(page.getByLabel('Language', { exact: true })).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), hash).toBeLessThanOrEqual(0);
      }
    });
  }
});

test('brings the drawings an older version kept, once, and leaves the old copy', async ({ page }) => {
  const old = JSON.stringify({ kind: 'house', name: 'Antiga', floors: ['Térreo'], walls: [{ id: 'P1', x1: 0, y1: 0, x2: 400, y2: 0, floor: 0 }], openings: [], rooms: [], devices: [], items: [] });
  await page.addInitScript((text) => localStorage.setItem('bancada.casa', text), old);
  await page.goto('/#casa');
  await expect(page.locator('.plan')).toBeVisible();
  await expect.poll(async () => (await stored<SavedHouse>(page, 'house'))?.walls.length).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('bancada.casa'))).toBe(old);

  // From now on the database is the one that counts.
  await stored(page, 'house', { ...await stored<SavedHouse>(page, 'house'), walls: [] });
  await page.reload();
  await expect(page.locator('.plan')).toBeVisible();
  expect((await stored<SavedHouse>(page, 'house')).walls).toEqual([]);
});

test('opens without the browser database', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get: () => { throw new Error('blocked'); } }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Exemplos', exact: true })).toBeVisible();
});
