import type { Page } from '@playwright/test';
import { example, expect, stored, test } from './support';

test('house: walls by hand, suggested points, cuts, 3D and tables', async ({ page }) => {
  await page.goto('/#house');
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  await page.getByRole('button', { name: 'Parede', exact: true }).click();
  const second = (await page.locator('.plan').boundingBox())!;
  const at = (x: number, y: number): [number, number] => [second.x + second.width / 2 + x, second.y + second.height / 2 + y];

  for (const point of [at(-200, -150), at(200, -150), at(200, 150), at(-200, 150), at(-200, -150)]) {
    await page.mouse.click(...point);
  }

  await page.getByRole('button', { name: 'Nome do cômodo' }).click();
  await page.mouse.click(...at(0, 0));
  await page.getByLabel('Uso (define os mínimos da norma)').selectOption('kitchen');
  await page.getByRole('button', { name: 'Porta', exact: true }).click();
  await page.mouse.click(...at(0, 150));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Sugerir pontos' }).click();
  await expect(page.locator('.notice')).toContainText('pontos colocados');
  expect(await page.locator('.conduit').count()).toBeGreaterThan(3);
  await page.getByRole('tab', { name: 'Onde quebrar' }).click();
  await expect(page.locator('.elevation tbody tr').first()).toBeVisible();
  await page.getByRole('tab', { name: '3D' }).click();
  await expect(page.locator('.stage canvas')).toBeVisible();
  await page.getByRole('tab', { name: 'Quadro e materiais' }).click();
  await expect(page.locator('.sheets')).toContainText('Tomadas');
  await expect(page.locator('.sheets')).not.toContainText('NaN');
});

test('house: two floors, gadgets sharing an outlet, manual sizing and rules', async ({ page }) => {
  await page.goto('/#house');
  await example(page, 'Sobrado com móveis e aparelhos');
  await page.getByRole('tab', { name: '1º andar' }).click();
  await expect(page.locator('.plan')).toContainText('Quarto gamer');
  await page.locator('.plan [data-id="T16"]').click();
  await expect(page.locator('.inspector')).toContainText('Ligado nesta tomada');
  await page.getByLabel('Ligar mais um').selectOption('heater');
  await expect(page.locator('.inspector .alert')).toContainText('Passou do limite');
  await page.getByRole('tab', { name: 'Dimensionar e normas' }).click();
  await page.getByLabel('Cabo do circuito 13').selectOption('2.5');
  await expect(page.locator('.sizing tr.bad').first()).toContainText('não protege o cabo');
  await expect(page.locator('.sizing')).toContainText('ABNT NBR 5410:2004');
  await expect(page.locator('.sizing tr', { hasText: 'Falta no fim do circuito' })).toContainText('0,8·U·S');
  await expect(page.locator('.sizing')).not.toContainText('NaN');
  await page.getByRole('button', { name: 'Voltar tudo ao automático' }).click();
  await expect(page.locator('.sizing')).not.toContainText('não protege o cabo');
  await page.getByRole('tab', { name: '3D' }).click();
  await page.getByLabel('Fios', { exact: true }).check();
  await page.getByLabel('Metragem', { exact: true }).check();
  await expect(page.locator('.stage canvas')).toBeVisible();
});

test('house: feed by hand, splice, loose points, highlight, floor outlet, layers and group editing', async ({ page }) => {
  await page.goto('/#house');
  await example(page, 'Casa térrea de 63 m²');
  type Saved = { devices: { id: string; kind: string; feed: string; from: string; place: string; sheet?: string }[]; walls: { id: string; x1: number }[]; sheets: { id: string }[] };
  const saved = (): Promise<Saved> => stored(page, 'house');
  const mark = (id: string): ReturnType<Page['locator']> => page.locator(`.plan [data-id="${id}"]`);
  const spot = async (id: string): Promise<[number, number]> => {
    const second = (await mark(id).boundingBox())!;

    return [second.x + second.width / 2, second.y + second.height / 2];
  };
  await expect.poll(async () => (await saved())?.devices?.length ?? 0).toBeGreaterThan(20);
  const outlets = (await saved()).devices.filter((device) => device.kind === 'outlet').map((device) => device.id);
  const one = async (id: string): Promise<Saved['devices'][number]> => (await saved()).devices.find((device) => device.id === id)!;

  const field = (name: string): ReturnType<Page['locator']> => page.locator('.inspector label', { hasText: new RegExp(`^${name}`) }).locator('select');

  // Loose point, shown by the highlight.
  await page.mouse.click(...await spot(outlets[0]));
  await field('Vem de').selectOption('off');
  await expect(page.locator(`.conduit title`, { hasText: new RegExp(`\\b${outlets[0]}\\b`) })).toHaveCount(0);
  await page.getByRole('button', { name: /Destacar problemas/ }).click();
  await expect(page.locator(`[data-problem="${outlets[0]}"]`)).toBeVisible();
  await expect(page.getByLabel(/Órfãos \(1\)/)).toBeChecked();
  await page.getByLabel(/Órfãos/).uncheck();
  await page.getByLabel(/Avisos/).uncheck();
  await expect(page.locator(`[data-problem="${outlets[0]}"]`)).toHaveCount(0);

  await field('Vem de').selectOption(outlets[1]);
  await field('Fios').selectOption('splice');
  await expect(page.locator(`[data-problem="${outlets[0]}"]`)).toBeVisible();
  await page.getByRole('button', { name: /Destacar problemas/ }).click();
  await page.mouse.click(...await spot(outlets[2]));
  await page.keyboard.down('Shift');
  await page.mouse.click(...await spot(outlets[1]));
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await one(outlets[2])).from).toBe(outlets[1]);
  expect((await one(outlets[2])).feed).toBe('path');

  await field('Posição').selectOption('floor');
  await expect.poll(async () => (await one(outlets[2])).place).toBe('floor');

  await page.keyboard.press('Escape');
  const before = await saved();
  await page.keyboard.press('Control+a');
  await expect(page.locator('.inspector h2')).toContainText('itens selecionados');
  const [x, y] = await spot(outlets[2]);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await saved()).walls[0].x1).toBeGreaterThan(before.walls[0].x1);
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await saved()).walls.length).toBe(before.walls.length * 2);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Separar por tipo' }).click();
  const circuits = await page.locator('.inspector dt', { hasText: 'Circuitos' }).locator('xpath=..').textContent();
  const wiring = page.locator('.sheet').nth(1);
  await wiring.getByLabel('Mostrar').uncheck();
  await expect(mark(outlets[1])).toHaveCount(0);
  await expect(page.locator('.inspector dt', { hasText: 'Circuitos' }).locator('xpath=..')).toHaveText(circuits!);
  await wiring.getByLabel('Mostrar').check();
  await wiring.getByLabel('Travar').check();
  await page.mouse.click(...await spot(outlets[1]));
  await expect(page.locator('.inspector h2').first()).not.toContainText('Tomada');

  for (const tab of ['3D', 'Arquitetura', 'Onde quebrar', 'Quadro e materiais', 'Dimensionar e normas']) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await page.waitForTimeout(300);
  }
});

test('dragging from the menu places one thing and lets go of the tool', async ({ page }) => {
  const drag = async (name: string, x: number, y: number): Promise<void> => {
    const button = page.locator('.palette').getByRole('button', { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    const second = (await button.boundingBox())!;
    await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
    await page.mouse.down();
    await page.mouse.move(second.x + second.width / 2 + 20, second.y + 10);
    await expect(page.locator('.carried')).toBeVisible();
    await page.mouse.move(x, y, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('.carried')).toHaveCount(0);
  };
  const middle = async (selector: string): Promise<[number, number]> => {
    const second = (await page.locator(selector).boundingBox())!;

    return [second.x + second.width / 2, second.y + second.height / 2];
  };
  type Saved = { devices: { kind: string }[]; items: { type: string; x: number; y: number }[] };
  const saved = (): Promise<Saved> => stored<Saved | undefined>(page, 'house').then((otherSaved) => otherSaved ?? { devices: [], items: [] } as unknown as Saved);
  await page.goto('/#house');
  await example(page, 'Casa térrea de 63 m²');
  await expect.poll(async () => (await saved()).devices.length).toBeGreaterThan(20);
  const first = await saved();

  // Every row of the menu has a picture, including the ones made from the 3D models.
  await expect.poll(() => page.locator('.palette .icon:empty').count(), { timeout: 15000 }).toBe(0);
  const [x, y] = await middle('.plan');
  await drag('Tomada no piso', x - 120, y + 120);
  await expect.poll(async () => (await saved()).devices.length).toBe(first.devices.length + 1);
  await drag('Sofá', x - 160, y + 160);
  await expect.poll(async () => (await saved()).items.length).toBe(first.items.length + 1);
  await expect(page.getByRole('button', { name: 'Selecionar', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Dropped outside the plan, nothing is placed.
  await drag('Poltrona', 700, 10);
  await page.waitForTimeout(600);
  expect((await saved()).items).toHaveLength(first.items.length + 1);
  await page.getByRole('tab', { name: 'Arquitetura' }).click();
  await expect(page.locator('.stage canvas')).toBeVisible();
  const [one, two] = await middle('.stage canvas');
  await page.waitForTimeout(500);
  await drag('Árvore', one - 300, two + 200);
  await expect.poll(async () => (await saved()).items.some((item) => item.type === 'tree')).toBe(true);
  await page.goto('/');
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  await expect(page.locator('.inspector')).toContainText('0 componentes');
  const [cx, cy] = await middle('canvas.board');
  await drag('Resistor', cx, cy);
  await expect.poll(() => stored(page, 'circuit').then((device) => JSON.stringify(device ?? '').match(/resistor/gi)?.length ?? 0)).toBeGreaterThan(0);
});

test('menus are filtered by what is typed, with or without accents', async ({ page }) => {
  await page.goto('/#house');
  const rows = page.locator('.palette details button');
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  const search = page.getByLabel('Buscar no menu');
  await search.fill('tomada piso');
  await expect(rows).toHaveText(['Tomada no piso']);
  await search.fill('sofa');
  await expect(rows).toHaveText(['Sofá']);
  await search.fill('jardim');
  expect(await rows.count()).toBeGreaterThan(3);
  await search.fill('xyz');
  await expect(page.locator('.palette .empty')).toContainText('Nada com');
  await search.press('Escape');
  await expect(rows).toHaveCount(all);
  await page.getByRole('tab', { name: 'Arquitetura' }).click();
  await page.getByLabel('Buscar no menu').fill('arvore');
  await expect(rows).toHaveText(['Árvore']);
  await page.goto('/');
  await page.getByLabel('Buscar componente').fill('resistor');
  await expect(rows.first()).toContainText('Resistor');
});
