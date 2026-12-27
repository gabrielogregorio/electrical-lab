import { choice, drag, expect, mark, openHouse, pick, savedHouse, spot, test } from './support';

test('a wall takes a typed length, splits in two and comes back with undo', async ({ page }) => {
  const { walls } = await openHouse(page);
  const wall = walls[0];
  const length = (word: typeof wall): number => Math.hypot(word.x2 - word.x1, word.y2 - word.y1);
  const [x, y] = await spot(page, wall.id);
  await page.mouse.click(x, y);
  await expect(page.locator('.inspector h2')).toContainText(`Parede ${wall.id}`);
  await page.getByLabel('Comprimento no eixo').fill(String(Math.round(length(wall)) + 50));
  await page.keyboard.press('Enter');
  await expect.poll(async () => Math.round(length((await savedHouse(page)).walls[0]))).toBe(Math.round(length(wall)) + 50);
  await page.getByRole('button', { name: 'Dividir em duas' }).click();
  await expect.poll(async () => (await savedHouse(page)).walls.length).toBe(walls.length + 1);
  await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
  await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
  await expect.poll(async () => (await savedHouse(page)).walls).toEqual(walls);
  await expect(page.getByRole('button', { name: 'Refazer', exact: true })).toBeEnabled();
});

test('doors, windows and gaps go in by the number keys and take a new width', async ({ page }) => {
  await page.goto('/#house');
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  const second = (await page.locator('.plan').boundingBox())!;
  const [x, y] = [second.x + second.width / 2, second.y + second.height / 2];
  await page.keyboard.press('p');
  await page.mouse.click(x - 300, y);
  await page.mouse.click(x + 300, y);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await savedHouse(page))?.walls.length).toBe(1);

  for (const [count, [key, kind, title]] of [['1', 'door', 'Porta'], ['2', 'window', 'Janela'], ['3', 'gap', 'Vão livre']].entries()) {
    await page.keyboard.press(key);
    await page.mouse.click(x - 200 + 200 * count, y);
    await page.keyboard.press('Escape');
    await expect(page.locator('.inspector h2')).toContainText(title);
    await expect.poll(async () => (await savedHouse(page)).openings.map((opening) => opening.kind).at(-1)).toBe(kind);
    await page.locator('.inspector').getByLabel('Largura').fill('66');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await savedHouse(page)).openings.at(-1)!.width).toBe(66);
    await page.mouse.click(x, y + 200);
  }

  expect((await savedHouse(page)).openings).toHaveLength(3);
});

test('an outlet moves to every place it can be', async ({ page }) => {
  const { devices } = await openHouse(page);
  const { id } = devices.find((device) => device.kind === 'outlet')!;
  await pick(page, id);

  for (const [value, expected] of [['110', { place: 'wall', height: 110 }], ['220', { place: 'wall', height: 220 }], ['floor', { place: 'floor', height: 0 }], ['ceiling', { place: 'ceiling' }], ['30', { place: 'wall', height: 30 }]] as const) {
    await choice(page, 'Posição').selectOption(value);
    await expect.poll(async () => (await savedHouse(page)).devices.find((device) => device.id === id)).toMatchObject(expected);
  }
});

test('dragging a point moves it, and Escape lets go of the selection', async ({ page }) => {
  const { devices } = await openHouse(page);
  const lamp = devices.find((device) => device.kind === 'light')!.id;
  const [x, y] = await spot(page, lamp);
  await drag(page, [x, y], [x + 50, y + 30]);
  await expect.poll(async () => (await savedHouse(page)).devices.find((device) => device.id === lamp)).not.toEqual(devices.find((device) => device.id === lamp));
  await expect(page.locator('.inspector h2').first()).toContainText(lamp);
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector h2').first()).toHaveText('Casa');
});

test('floors are added, renamed and removed', async ({ page }) => {
  const { walls } = await openHouse(page);
  await page.getByRole('button', { name: '+ Andar' }).click();
  await expect.poll(async () => (await savedHouse(page)).floors.length).toBe(2);
  expect((await savedHouse(page)).walls.length).toBe(walls.length * 2);
  await page.getByLabel('Andar 1', { exact: true }).fill('Mezanino');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Mezanino' })).toBeVisible();
  await page.locator('.floor').nth(1).getByRole('button', { name: 'Remover' }).click();
  await expect.poll(async () => (await savedHouse(page)).floors.length).toBe(1);
  expect((await savedHouse(page)).walls.length).toBe(walls.length);
});

test('layers are created, used, renamed and removed without losing what is inside', async ({ page }) => {
  const { devices } = await openHouse(page);
  await page.getByRole('button', { name: 'Nova camada' }).click();
  const second = page.locator('.sheet').nth(1);
  await expect(second.getByRole('button', { name: 'Em uso' })).toBeVisible();
  await second.getByRole('textbox').fill('Reforma');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await savedHouse(page)).sheets[1]?.name).toBe('Reforma');
  const { id } = devices.find((device) => device.kind === 'outlet')!;
  const layer = (await savedHouse(page)).sheets[1].id;
  await pick(page, id);
  await choice(page, 'Camada').selectOption(layer);
  await expect.poll(async () => (await savedHouse(page)).devices.find((device) => device.id === id)!.sheet).toBe(layer);
  await page.keyboard.press('Escape');
  await second.getByRole('button', { name: 'Remover' }).click();
  await expect.poll(async () => (await savedHouse(page)).sheets.length).toBe(1);
  expect((await savedHouse(page)).devices.length).toBe(devices.length);
});

test('the tape measures between two clicks', async ({ page }) => {
  const { devices } = await openHouse(page);
  const [first, second] = devices.filter((device) => device.kind === 'light').map((device) => device.id);
  await page.keyboard.press('m');
  await page.mouse.click(...await spot(page, first));
  const [x, y] = await spot(page, second);
  await page.mouse.move(x, y, { steps: 3 });
  await page.mouse.click(x, y);
  await expect(page.locator('.plan')).toContainText(/\d,\d+ m/);
});

test('switching off what the plan shows does not touch the house', async ({ page }) => {
  const before = await openHouse(page);
  await expect(page.locator('.conduit').first()).toBeAttached();
  await page.getByLabel('Eletrodutos', { exact: true }).uncheck();
  await expect(page.locator('.conduit')).toHaveCount(0);
  await page.getByLabel('Pontos', { exact: true }).uncheck();
  await expect(mark(page, before.devices[0].id)).toHaveCount(0);
  await page.getByLabel('Pontos', { exact: true }).check();
  await expect(mark(page, before.devices[0].id)).toBeVisible();
  expect(await savedHouse(page)).toEqual(before);
});

test('the actions at the bottom work with a click', async ({ page }) => {
  const { devices } = await openHouse(page);
  const actions = page.locator('.keys .actions');
  await pick(page, devices.find((device) => device.kind === 'light')!.id);
  await actions.getByRole('button', { name: 'Duplicar Ctrl+D' }).click();
  await expect.poll(async () => (await savedHouse(page)).devices.length).toBe(devices.length + 1);
  await actions.getByRole('button', { name: 'Desfazer Ctrl+Z' }).click();
  await expect.poll(async () => (await savedHouse(page)).devices.length).toBe(devices.length);
  await actions.getByRole('button', { name: 'Ligar W' }).click();
  await expect(page.locator('.run').getByRole('button', { name: 'Ligar', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await actions.getByRole('button', { name: 'Cancelar Esc' }).click();
  await expect(page.locator('.run').getByRole('button', { name: 'Ligar', exact: true })).toHaveAttribute('aria-pressed', 'false');
});
