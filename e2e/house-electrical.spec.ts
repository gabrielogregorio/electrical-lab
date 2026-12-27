import { choice, drag, expect, mark, openHouse, pick, savedHouse, spot, test } from './support';

test('everything can be let loose and joined again', async ({ page }) => {
  const { devices } = await openHouse(page);
  const runs = await page.locator('.conduit').count();
  await page.keyboard.press('Control+a');
  await choice(page, 'Ligação dos pontos').selectOption('off');
  await expect(page.locator('.conduit')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Destacar problemas/ })).not.toContainText('(0)');
  expect((await savedHouse(page)).devices.length).toBe(devices.length);
  await choice(page, 'Ligação dos pontos').selectOption('auto');
  await expect(page.locator('.conduit')).toHaveCount(runs);
});

test('a new point can come loose, and then takes the shortest way with one button', async ({ page }) => {
  const { devices } = await openHouse(page);
  await choice(page, 'Ponto novo entra').selectOption('off');
  const [x, y] = await spot(page, devices.find((device) => device.kind === 'light')!.id);
  await page.locator('.palette').getByRole('button', { name: 'Lâmpada no teto' }).click();
  await page.mouse.click(x + 60, y + 40);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await savedHouse(page)).devices.length).toBe(devices.length + 1);
  const made = async (): Promise<string> => (await savedHouse(page)).devices.find((fixture) => !devices.some((device) => device.id === fixture.id))!.feed;
  expect(await made()).toBe('off');
  await page.getByRole('button', { name: 'Ligar pelo caminho mais curto' }).click();
  await expect.poll(made).toBe('auto');
});

test('earth leaves and returns to several points at once, and the check says so', async ({ page }) => {
  await openHouse(page);
  const earths = async (): Promise<number> => page.locator('.conduit title').evaluateAll((all) => all.filter((time) => time.textContent.includes('terra')).length);
  expect(await earths()).toBeGreaterThan(5);
  await page.keyboard.press('Control+a');
  await choice(page, 'Terra nos pontos').selectOption('no');
  await expect.poll(earths).toBe(0);
  await choice(page, 'Terra nos pontos').selectOption('house');
  await expect.poll(earths).toBeGreaterThan(5);
  await page.keyboard.press('Escape');
  await choice(page, 'Fio terra').selectOption('none');
  await expect.poll(earths).toBe(0);
  await expect(page.locator('.inspector .checks')).toContainText('sem terra');
  await choice(page, 'Fio terra').selectOption('all');
  await expect(page.locator('.inspector .checks li', { hasText: 'sem terra' })).toHaveCount(0);
});

test('three switches on one light become three-way and four-way', async ({ page }) => {
  const { devices } = await openHouse(page);
  const lamp = devices.find((fixture) => fixture.kind === 'light' && devices.filter((device) => device.controls.includes(fixture.id)).length === 1)!.id;
  const others = devices.filter((device) => device.kind === 'switch' && !device.controls.includes(lamp)).map((device) => device.id);
  await pick(page, lamp);
  await expect(page.locator('.wiring figcaption')).toHaveText('Interruptor simples');
  await choice(page, 'Ligar também de outro lugar').selectOption(others[0]);
  await expect(page.locator('.wiring figcaption')).toContainText('three-way');
  await choice(page, 'Adicionar interruptor').selectOption(others[1]);
  await expect(page.locator('.wiring figcaption')).toContainText('four-way');
  await page.locator('.linked').last().getByRole('button', { name: 'Tirar' }).click();
  await expect(page.locator('.wiring figcaption')).toContainText('three-way');
});

test('an appliance takes another connection and the wires follow', async ({ page }) => {
  const { devices } = await openHouse(page);
  const { id } = devices.find((device) => device.kind === 'appliance')!;
  await pick(page, id);
  await expect(page.locator('.wiring figcaption')).toContainText('terra');
  await choice(page, 'Ligação').selectOption('FF');
  await expect(page.locator('.wiring figcaption')).toContainText('Fase + fase');
  await expect(page.locator('.wiring figcaption')).not.toContainText('terra');
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector .checks')).toContainText('ligação sem terra');
});

test('the cable and the breaker of a circuit change from the point, and the check complains', async ({ page }) => {
  const { devices } = await openHouse(page);
  await pick(page, devices.find((device) => device.kind === 'appliance' && /Chuveiro/.test(device.name))!.id);
  await choice(page, 'Cabo do circuito').selectOption('1.5');
  await expect(page.locator('.inspector .alert').first()).toContainText('Não atende');
  await page.getByRole('button', { name: /^Usar .* A$/ }).click();
  await expect(page.locator('.inspector .alert')).toHaveCount(0);
});

test('highlighted problems are walked one by one and filtered by kind', async ({ page }) => {
  const { devices } = await openHouse(page);
  const [one, second] = devices.filter((device) => device.kind === 'outlet').map((device) => device.id);

  for (const id of [one, second]) {
    await pick(page, id);
    await page.getByRole('button', { name: 'Desligar este ponto' }).click();
    await page.keyboard.press('Escape');
  }

  await page.keyboard.press('d');
  const bar = page.getByLabel('Problemas destacados');
  await bar.getByRole('button', { name: 'Próximo' }).click();
  const first = await bar.locator('output').textContent();
  await bar.getByRole('button', { name: 'Próximo' }).click();
  await expect(bar.locator('output')).not.toHaveText(first!);
  await bar.getByRole('button', { name: 'Anterior' }).click();
  await expect(bar.locator('output')).toHaveText(first!);

  for (const box of await bar.getByRole('checkbox').all()) {
    await box.uncheck();
  }

  await expect(bar.locator('output')).toHaveText('Nada para destacar.');
  await page.keyboard.press('d');
  await expect(bar).toHaveCount(0);
});

test('a gadget leaves the socket, returns to the nearest one and turns', async ({ page }) => {
  const { items } = await openHouse(page, 'Sobrado com móveis e aparelhos');
  const gadget = items.find((item) => item.plug)!;
  const now = async (): Promise<typeof gadget> => (await savedHouse(page)).items.find((item) => item.id === gadget.id)!;
  await mark(page, gadget.id).first().dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Tirar da tomada' }).click();
  await expect.poll(async () => (await now()).plug).toBe('');
  await page.getByRole('button', { name: 'Ligar na tomada mais próxima' }).click();
  await expect.poll(async () => (await now()).plug).not.toBe('');
  await page.keyboard.press('r');
  await expect.poll(async () => (await now()).turn).toBe((gadget.turn + 90) % 360);
});

test('two points that are not joined cannot be separated, and nothing changes', async ({ page }) => {
  const before = await openHouse(page);
  const lamps = before.devices.filter((device) => device.kind === 'light').map((device) => device.id);
  const outlet = before.devices.filter((device) => device.kind === 'outlet').at(-1)!.id;
  await page.keyboard.press('x');
  await drag(page, await spot(page, lamps[0]), await spot(page, outlet));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Desfazer', exact: true })).toBeEnabled();
  expect((await savedHouse(page)).devices).toEqual(before.devices);
});
