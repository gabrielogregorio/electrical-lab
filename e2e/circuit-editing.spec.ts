import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { example, expect, stored, test } from './support';

const panel = (page: Page): ReturnType<Page['locator']> => page.locator('.inspector');

async function counts(page: Page): Promise<[number, number]> {
  await page.keyboard.press('Escape');
  const text = (await panel(page).textContent())!;

  return [Number(text.match(/(\d+) componentes/)![1]), Number(text.match(/(\d+) fios/)![1])];
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await example(page, 'LED com chave');
});

test('copy, paste, duplicate, cut and delete change the drawing, and undo brings it back', async ({ page }) => {
  const [parts, wires] = await counts(page);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  expect(await counts(page)).toEqual([parts * 2, wires * 2]);
  await page.keyboard.press('Control+z');
  expect(await counts(page)).toEqual([parts, wires]);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+d');
  expect(await counts(page)).toEqual([parts * 2, wires * 2]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+x');
  expect(await counts(page)).toEqual([0, 0]);
  await page.keyboard.press('Control+v');
  expect(await counts(page)).toEqual([parts, wires]);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  expect(await counts(page)).toEqual([0, 0]);
});

test('pausing stops the clock, a step moves it, and it runs again', async ({ page }) => {
  const status = page.locator('.status .mono');
  await expect(status).toContainText('nós');
  await page.keyboard.press('Space');
  await expect(status).toContainText('pausado');
  await expect(page.getByRole('button', { name: 'Rodar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Passo', exact: true }).click();
  await expect(status).toContainText('pausado');
  await page.getByRole('button', { name: 'Rodar', exact: true }).click();
  await expect(status).not.toContainText('pausado');
  await expect(page.getByRole('button', { name: 'Passo', exact: true })).toBeDisabled();
});

test('a saved circuit opens again the same', async ({ page }, info) => {
  const before = await counts(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const path = info.outputPath('salvo.circuito.json');
  await file.saveAs(path);
  expect(JSON.parse(await readFile(path, 'utf8')).kind).toBe('circuit');
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  expect(await counts(page)).toEqual([0, 0]);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Abrir', exact: true }).click();
  await (await chooser).setFiles(path);
  await expect(panel(page)).toContainText(`${before[0]} componentes`);
  expect(await counts(page)).toEqual(before);
});

for (const [what, content, message] of [
  ['broken text', '{ não é json', 'JSON válido'],
  ['a house', '{"kind":"house","version":1}', 'circuito'],
]) {
  test(`opening ${what} explains the problem and keeps the drawing`, async ({ page }) => {
    const before = await counts(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Abrir', exact: true }).click();
    await (await chooser).setFiles({ name: 'ruim.json', mimeType: 'application/json', buffer: Buffer.from(content) });
    await expect(page.locator('.notice')).toContainText(message);
    await page.getByRole('button', { name: 'Entendi' }).click();
    await expect(page.locator('.notice')).toHaveCount(0);
    expect(await counts(page)).toEqual(before);
  });
}

test('a damaged save in the browser does not stop the app from opening', async ({ page }) => {
  await stored(page, 'circuit', { kind: 'circuit', parts: 7 });
  await stored(page, 'house', 'half a file');
  await stored(page, 'language', 42);
  await page.reload();
  await expect(panel(page)).toContainText('componentes');
  await page.goto('/#house');
  await expect(page.locator('.plan')).toBeVisible();
});

test('the oscilloscope gets a channel and lets it go', async ({ page }) => {
  await example(page, 'Pisca-pisca com 555');
  const chips = page.locator('.scope .chips button');
  await expect(chips.first()).toBeVisible();
  const before = await chips.count();
  await chips.first().click();
  await expect(chips).toHaveCount(before - 1);
  await page.keyboard.press('Control+z');
  await expect(chips).toHaveCount(before);
});

test('the DC sweep draws a curve', async ({ page }) => {
  await example(page, 'LED com chave');
  await page.getByRole('button', { name: 'Varredura DC' }).click();
  await expect(page.locator('dialog .plot').first()).toBeVisible();
  await expect(page.locator('dialog')).not.toContainText('NaN');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
});

test('the circuit is still there after visiting the house', async ({ page }) => {
  const before = await counts(page);
  await page.getByRole('link', { name: 'Casa' }).click();
  await expect(page.locator('.plan')).toBeVisible();
  await page.goBack();
  await expect(panel(page)).toContainText(`${before[0]} componentes`);
  expect(await counts(page)).toEqual(before);
});

test('the list of controls hides and comes back', async ({ page }) => {
  await expect(page.locator('.keys li').first()).toBeVisible();
  await page.keyboard.press('h');
  await expect(page.locator('.keys li')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mostrar controles' }).click();
  await expect(page.locator('.keys li').first()).toBeVisible();
});
