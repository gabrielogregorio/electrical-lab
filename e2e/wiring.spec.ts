import { example, expect, test } from './support';

test('wiring by hand: board to outlet, outlet to outlet, two switches on one light, cutting a run', async ({ page }) => {
  await page.goto('/#casa');
  await example(page, 'Casa térrea de 63 m²');
  type Saved = { devices: { id: string; kind: string; feed: string; from: string; controls: string[] }[] };
  const saved = (): Promise<Saved> => page.evaluate(() => JSON.parse(localStorage.getItem('bancada.casa')!));
  await expect.poll(async () => (await saved())?.devices?.length ?? 0).toBeGreaterThan(20);
  const { devices } = await saved();
  const one = async (id: string): Promise<Saved['devices'][number]> => (await saved()).devices.find((d) => d.id === id)!;
  const spot = async (id: string): Promise<[number, number]> => {
    const b = (await page.locator(`.plan [data-id="${id}"]`).boundingBox())!;

    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const pull = async (a: string, b: string): Promise<void> => {
    await page.mouse.move(...await spot(a));
    await page.mouse.down();
    await page.mouse.move(...await spot(b), { steps: 5 });
    await page.mouse.up();
  };
  const board = devices.find((d) => d.kind === 'board')!.id;
  const [t1, t2] = devices.filter((d) => d.kind === 'outlet').map((d) => d.id);
  await page.keyboard.press('w');
  await pull(board, t1);
  await expect.poll(async () => (await one(t1)).from).toBe(board);
  await pull(t1, t2);
  await expect.poll(async () => await one(t2)).toMatchObject({ feed: 'splice', from: t1 });

  // The other way round would close a loop: nothing changes.
  await pull(t2, t1);
  await page.waitForTimeout(600);
  expect(await one(t1)).toMatchObject({ feed: 'path', from: board });

  // Lights from two places.
  const lamp = devices.find((d) => d.kind === 'light' && devices.filter((s) => s.controls.includes(d.id)).length === 1)!.id;
  const second = devices.find((d) => d.kind === 'switch' && !d.controls.includes(lamp))!.id;
  await pull(second, lamp);
  await expect.poll(async () => (await one(second)).controls).toContain(lamp);
  await expect(page.locator('.wiring figcaption')).toContainText('three-way');

  // The same pull again undoes it, and the Desligar button lets go with a click.
  await pull(second, lamp);
  await expect.poll(async () => (await one(second)).controls).not.toContain(lamp);
  await page.locator('.run').getByRole('button', { name: 'Desligar' }).click();
  await page.mouse.click(...await spot(t2));
  await expect.poll(async () => (await one(t2)).feed).toBe('off');
  await page.getByRole('button', { name: 'Ligar pelo caminho mais curto' }).click();
  await expect.poll(async () => (await one(t2)).feed).toBe('auto');
  await page.getByRole('button', { name: 'Desligar este ponto' }).click();
  await expect.poll(async () => (await one(t2)).feed).toBe('off');

  // Cutting the run that gets to a point leaves it loose.
  const run = page.locator('.conduit', { has: page.locator('title', { hasText: new RegExp(`${board} a ${t1},`) }) });
  await run.first().dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  await expect.poll(async () => (await one(t1)).feed).toBe('off');
});

test('outlet to switch to lamp by hand, and earth taken out', async ({ page }) => {
  await page.goto('/#casa');
  await example(page, 'Casa térrea de 63 m²');
  type Saved = { settings: { earth: string }; devices: { id: string; kind: string; feed: string; from: string; controls: string[]; wires?: Record<string, boolean> }[] };
  const saved = (): Promise<Saved> => page.evaluate(() => JSON.parse(localStorage.getItem('bancada.casa')!));
  await expect.poll(async () => (await saved())?.devices?.length ?? 0).toBeGreaterThan(20);
  const { devices } = await saved();
  const one = async (id: string): Promise<Saved['devices'][number]> => (await saved()).devices.find((d) => d.id === id)!;
  const spot = async (id: string): Promise<[number, number]> => {
    const b = (await page.locator(`.plan [data-id="${id}"]`).boundingBox())!;

    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const outlet = devices.find((d) => d.kind === 'outlet')!.id;
  const sw = devices.find((d) => d.kind === 'switch' && d.controls.length === 1)!;
  await page.locator('.run').getByRole('button', { name: 'Ligar', exact: true }).click();
  await page.mouse.move(...await spot(outlet));
  await page.mouse.down();
  await page.mouse.move(...await spot(sw.id), { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => await one(sw.id)).toMatchObject({ feed: 'splice', from: outlet });
  expect(await one(sw.controls[0])).toMatchObject({ feed: 'splice', from: sw.id });
  await page.keyboard.press('v');
  await page.mouse.click(...await spot(outlet));
  await page.getByLabel('Terra', { exact: true }).uncheck();
  await expect.poll(async () => (await one(outlet)).wires).toEqual({ terra: false });
  await page.keyboard.press('Escape');
  await page.locator('label', { hasText: 'Fio terra' }).locator('select').selectOption('none');
  await expect.poll(async () => (await saved()).settings.earth).toBe('none');
});
