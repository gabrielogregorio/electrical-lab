import { example, expect, stored, test } from './support';

test('wiring by hand: board to outlet, outlet to outlet, two switches on one light, cutting a run', async ({ page }) => {
  await page.goto('/#house');
  await example(page, 'Casa térrea de 63 m²');
  type Saved = { devices: { id: string; kind: string; feed: string; from: string; controls: string[] }[] };
  const saved = (): Promise<Saved> => stored(page, 'house');
  await expect.poll(async () => (await saved())?.devices?.length ?? 0).toBeGreaterThan(20);
  const { devices } = await saved();
  const one = async (id: string): Promise<Saved['devices'][number]> => (await saved()).devices.find((device) => device.id === id)!;
  const spot = async (id: string): Promise<[number, number]> => {
    const two = (await page.locator(`.plan [data-id="${id}"]`).boundingBox())!;

    return [two.x + two.width / 2, two.y + two.height / 2];
  };
  const pull = async (first: string, two: string): Promise<void> => {
    await page.mouse.move(...await spot(first));
    await page.mouse.down();
    await page.mouse.move(...await spot(two), { steps: 5 });
    await page.mouse.up();
  };
  const board = devices.find((device) => device.kind === 'board')!.id;
  const [t1, t2] = devices.filter((device) => device.kind === 'outlet').map((device) => device.id);
  await page.keyboard.press('w');
  await pull(board, t1);
  await expect.poll(async () => (await one(t1)).from).toBe(board);
  await pull(t1, t2);
  await expect.poll(async () => await one(t2)).toMatchObject({ feed: 'splice', from: t1 });

  // The other way round would close a loop: nothing changes.
  await pull(t2, t1);
  await page.waitForTimeout(600);
  expect(await one(t1)).toMatchObject({ feed: 'path', from: board });

  const lamp = devices.find((fixture) => fixture.kind === 'light' && devices.filter((device) => device.controls.includes(fixture.id)).length === 1)!.id;
  const second = devices.find((device) => device.kind === 'switch' && !device.controls.includes(lamp))!.id;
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

  const run = page.locator('.conduit', { has: page.locator('title', { hasText: new RegExp(`${board} a ${t1},`) }) });
  await run.first().dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  await expect.poll(async () => (await one(t1)).feed).toBe('off');
});

test('outlet to switch to lamp by hand, and earth taken out', async ({ page }) => {
  await page.goto('/#house');
  await example(page, 'Casa térrea de 63 m²');
  type Saved = { settings: { earth: string }; devices: { id: string; kind: string; feed: string; from: string; controls: string[]; wires?: Record<string, boolean> }[] };
  const saved = (): Promise<Saved> => stored(page, 'house');
  await expect.poll(async () => (await saved())?.devices?.length ?? 0).toBeGreaterThan(20);
  const { devices } = await saved();
  const one = async (id: string): Promise<Saved['devices'][number]> => (await saved()).devices.find((device) => device.id === id)!;
  const spot = async (id: string): Promise<[number, number]> => {
    const second = (await page.locator(`.plan [data-id="${id}"]`).boundingBox())!;

    return [second.x + second.width / 2, second.y + second.height / 2];
  };
  const outlet = devices.find((device) => device.kind === 'outlet')!.id;
  const sw = devices.find((device) => device.kind === 'switch' && device.controls.length === 1)!;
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
  await expect.poll(async () => (await one(outlet)).wires).toEqual({ earth: false });
  await page.keyboard.press('Escape');
  await page.locator('label', { hasText: 'Fio terra' }).locator('select').selectOption('none');
  await expect.poll(async () => (await saved()).settings.earth).toBe('none');
});
