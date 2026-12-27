import type { Page } from '@playwright/test';
import { example, expect, test } from './support';

/** An empty circuit opens centred on a 20-unit tall sheet with 3 units of margin. */
async function board(page: Page): Promise<{ x: number; y: number; scale: number }> {
  const second = (await page.locator('canvas.board').boundingBox())!;

  return { x: second.x + second.width / 2, y: second.y + second.height / 2, scale: second.height / 26 };
}

test('draws a divider by hand, reads it, undoes and redoes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Novo', exact: true }).click();
  await expect(page.locator('.inspector')).toContainText('0 componentes, 0 fios');
  const circuit = await board(page);
  await page.getByPlaceholder('Buscar componente').fill('bateria');
  await page.getByRole('button', { name: 'Bateria', exact: true }).click();
  await page.mouse.click(circuit.x, circuit.y);
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector h2')).toContainText('Bateria');
  await page.getByPlaceholder('Buscar componente').fill('resistor');
  await page.getByRole('button', { name: 'Resistor', exact: true }).click();
  await page.mouse.click(circuit.x, circuit.y + 7 * circuit.scale);
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector h2')).toContainText('Resistor');
  await page.locator('.inspector').getByLabel('Resistência').first().fill('4k7');
  await page.keyboard.press('Enter');

  // Pins sit 2 units from the centre of the part.
  for (const step of [-1, 1]) {
    await page.mouse.move(circuit.x + step * 2 * circuit.scale, circuit.y);
    await page.mouse.down();
    await page.mouse.move(circuit.x + step * 2 * circuit.scale, circuit.y + 7 * circuit.scale, { steps: 4 });
    await page.mouse.up();
  }

  await page.mouse.click(circuit.x, circuit.y + 7 * circuit.scale);
  await expect(page.locator('.inspector .stats').first()).toContainText('mA');
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector')).toContainText('2 componentes, 2 fios');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.inspector')).toContainText('2 componentes, 1 fios');
  await page.keyboard.press('Control+y');
  await expect(page.locator('.inspector')).toContainText('2 componentes, 2 fios');
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator('.inspector')).toContainText('2 componentes, 2 fios');
});

test('every example runs without error', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Exemplos' }).click();
  const titles = await page.locator('.examples button').allTextContents();
  await page.keyboard.press('Escape');
  expect(titles.length).toBeGreaterThan(10);

  for (const title of titles) {
    await page.getByRole('button', { name: 'Exemplos' }).click();
    await page.locator('.examples').getByRole('button', { name: title, exact: true }).click();
    await expect(page.locator('.status .mono'), title).toContainText('nós');
    await expect(page.locator('.status.alert'), title).toHaveCount(0);
  }
});

test('Bode, sweep and truth table', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Exemplos' }).click();
  await page.locator('.examples').getByRole('button', { name: 'Amplificador emissor comum' }).click();
  await page.getByRole('button', { name: 'Bode' }).click();
  await expect(page.locator('.plot')).toHaveCount(2);
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Exemplos' }).click();
  await page.locator('.examples').getByRole('button', { name: 'Somador de 4 bits' }).click();
  await page.getByRole('button', { name: 'Tabela verdade' }).click();
  await expect(page.locator('.truth tbody tr')).toHaveCount(512);
});

test('a LED burns, says why and can be replaced; the cutter removes a wire', async ({ page }) => {
  await page.goto('/');
  await example(page, 'LED sem resistor');
  const box = (await page.locator('canvas.board').boundingBox())!;
  // Cutting across the drawing, below the text, hits the wires but keeps every part.
  await page.getByRole('button', { name: 'Cortar fio' }).click();
  const before = Number((await page.locator('.inspector').textContent())!.match(/(\d+) fios/)![1]);
  const parts = (await page.locator('.inspector').textContent())!.match(/(\d+) componentes/)![1];
  await page.mouse.move(box.x + 20, box.y + box.height * 0.35);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 20, box.y + box.height * 0.35, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.inspector')).toContainText(`${parts} componentes`);
  const after = Number((await page.locator('.inspector').textContent())!.match(/(\d+) fios/)![1]);
  expect(after).toBeLessThan(before);
  await page.getByRole('button', { name: 'Desfazer', exact: true }).click();
  await expect(page.locator('.inspector')).toContainText(`${before} fios`);

  await example(page, 'LED sem resistor');
  await page.getByRole('tab', { name: '3D' }).click();
  await expect(page.locator('.stage canvas')).toBeVisible();
  await page.getByRole('tab', { name: 'Esquema' }).click();
  // Finds S1 by asking the status line what is under the mouse.
  let found = false;

  for (let y = 0.2; y < 0.8 && !found; y += 0.03) {
    for (let x = 0.2; x < 0.55 && !found; x += 0.015) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
      await page.waitForTimeout(12);
      found = (await page.locator('.status').textContent())!.startsWith('S1');

      if (found) {
        await page.mouse.down();
        await page.mouse.up();
      }
    }
  }

  expect(found).toBe(true);
  await expect(page.locator('.burnt')).toContainText('queimou por corrente');
  await page.getByRole('button', { name: 'Ver peça' }).click();
  await expect(page.locator('.plate')).toContainText('Esta peça queimou');
  await expect(page.locator('.plate')).toContainText('30 mA');
});

test('hovering explains a button', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Bode' }).hover();
  await expect(page.locator('.tip')).toBeVisible();
  await expect(page.locator('.tip')).toContainText('frequência');
});

test('text on canvases never uses a font so small that the letters pile up', async ({ page }) => {
  await page.addInitScript(() => {
    const fonts: number[] = [];
    Object.assign(window, { fonts });
    const write = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...given): void {
      fonts.push(parseFloat(/([\d.]+)px/.exec(this.font)![1]));
      write.apply(this, given);
    };
  });
  const smallest = (): Promise<number> => page.evaluate(() => Math.min(...(window as unknown as { fonts: number[] }).fonts));
  await page.goto('/');
  await example(page, 'LED sem resistor');
  await expect.poll(smallest).toBeGreaterThanOrEqual(10);
  await page.getByRole('tab', { name: '3D' }).click();
  await page.getByRole('tab', { name: 'Placa' }).click();
  await expect(page.locator('.stage canvas')).toBeVisible();
  await page.waitForTimeout(500);
  expect(await smallest()).toBeGreaterThanOrEqual(10);
});
