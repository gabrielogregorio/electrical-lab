import { choice, example, expect, openHouse, savedHouse, test } from './support';

const VIEWS = ['Onde quebrar', '3D', 'Arquitetura', 'Quadro e materiais', 'Dimensionar e normas', 'Planta'];

test('a saved house opens again the same', async ({ page }, info) => {
  const before = await openHouse(page, 'Sobrado com móveis e aparelhos');
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const path = info.outputPath('salva.casa.json');
  await file.saveAs(path);
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  await expect.poll(async () => (await savedHouse(page)).walls.length).toBe(0);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Abrir', exact: true }).click();
  await (await chooser).setFiles(path);
  await expect.poll(async () => (await savedHouse(page)).walls.length).toBe(before.walls.length);
  expect(await savedHouse(page)).toEqual(before);
});

for (const [what, content, message] of [
  ['broken text', 'isto não é json', 'JSON válido'],
  ['a circuit', '{"kind":"circuit","parts":[],"wires":[]}', 'não é uma casa'],
  ['an impossible measure', '{"kind":"house","walls":[{"id":"P1","x1":"abc","y1":0,"x2":1,"y2":1}],"openings":[],"rooms":[],"devices":[]}', 'medida inválida'],
]) {
  test(`opening ${what} explains the problem and keeps the house`, async ({ page }) => {
    const before = await openHouse(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Abrir', exact: true }).click();
    await (await chooser).setFiles({ name: 'ruim.json', mimeType: 'application/json', buffer: Buffer.from(content) });
    await expect(page.locator('.notice')).toContainText(message);
    expect(await savedHouse(page)).toEqual(before);
  });
}

test('the house and its settings survive a reload', async ({ page }) => {
  await openHouse(page);
  await choice(page, 'Entrada de energia').selectOption('127/220-3');
  await choice(page, 'Tipo de cabo').selectOption('multi');
  await page.getByLabel('Temperatura ambiente').fill('40');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await savedHouse(page)).settings).toMatchObject({ supply: '127/220-3', cabling: 'multi', temperature: 40 });
  const before = await savedHouse(page);
  await page.reload();
  await expect(choice(page, 'Entrada de energia')).toHaveValue('127/220-3');
  await expect(page.getByLabel('Temperatura ambiente')).toHaveValue('40');
  expect(await savedHouse(page)).toEqual(before);
});

test('every ready-made house opens in every view', async ({ page }) => {
  test.slow();
  await page.goto('/#house');
  await page.getByRole('button', { name: 'Exemplos', exact: true }).click();
  const titles = await page.locator('.examples button').allTextContents();
  await page.keyboard.press('Escape');
  expect(titles.length).toBeGreaterThan(2);

  for (const title of titles) {
    await example(page, title);

    for (const view of VIEWS) {
      await page.getByRole('tab', { name: view, exact: true }).click();
      await expect(page.getByRole('tab', { name: view, exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('main'), `${title}, ${view}`).not.toContainText(/NaN|undefined|Infinity/);
    }
  }
});
