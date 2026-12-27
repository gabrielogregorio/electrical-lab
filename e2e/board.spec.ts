import { example, expect, test } from './support';

test('circuit board: settings, a missing joint cuts the current, turning over', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await example(page, 'Pisca-pisca com 555');
  await page.getByRole('tab', { name: '3D' }).click();
  await page.getByRole('tab', { name: 'Placa' }).click();
  const stage = page.locator('.stage[data-ready=placa]');
  await stage.waitFor();
  const panel = page.locator('.inspector');
  await expect(panel).toContainText('Trilha aguenta');
  await page.getByLabel('Tipo de placa').selectOption('phenolic');
  await expect(page.getByLabel('Cor do verniz')).toHaveCount(0);
  await page.getByLabel('Tipo de placa').selectOption('fr4');
  await page.getByLabel('Cor do verniz').selectOption('blue');
  await stage.waitFor();
  const second = (await stage.boundingBox())!;

  // Tries spots along the board until a part answers.
  for (let index = 0; index < 24 && (await page.getByRole('region', { name: 'Na placa' }).count()) === 0; index += 1) {
    await page.mouse.click(second.x + second.width * (0.36 + 0.05 * (index % 8)), second.y + second.height * (0.42 + 0.08 * Math.floor(index / 8)));
  }

  const joints = page.getByRole('region', { name: 'Na placa' });
  await expect(joints).toBeVisible();
  const before = await panel.locator('h2').innerText();
  await joints.locator('select').first().selectOption('open');
  await joints.getByRole('button', { name: /Girar na placa/ }).click();
  await expect(joints.getByRole('button', { name: 'Posição automática' })).toBeEnabled();
  await expect(panel.locator('h2')).toHaveText(before);
  await page.keyboard.press('Escape');
  await expect(panel).toContainText('sem solda');
  await page.getByRole('button', { name: 'Refazer soldas' }).click();
  await expect(panel).not.toContainText('Com defeito');
  await page.getByRole('button', { name: 'Virar placa' }).click();
  await expect(page.getByRole('button', { name: 'Virar placa' })).toHaveAttribute('aria-pressed', 'true');
});
