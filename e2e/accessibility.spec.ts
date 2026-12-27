import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { example, expect, openHouse, pick, test } from './support';

const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function audit(page: Page, name: string): Promise<void> {
  const { violations, passes } = await new AxeBuilder({ page }).withTags(WCAG_AA_TAGS).analyze();
  expect(passes.length, name).toBeGreaterThan(5);
  expect(violations.map((result) => `${result.id}: ${result.nodes.map((nodeResult) => nodeResult.html.slice(0, 160)).join(' | ')}`), name).toEqual([]);
}

test('circuits have no WCAG A or AA violation, dialogs and warnings included', async ({ page }) => {
  await page.goto('/');
  await example(page, 'LED sem resistor');
  await audit(page, 'circuit');

  for (const button of ['Exemplos', 'Exportar', 'Tabela verdade']) {
    await page.getByRole('button', { name: button, exact: true }).click();
    await audit(page, button);
    await page.keyboard.press('Escape');
  }
});

test('every view of the house has no WCAG A or AA violation', async ({ page }) => {
  test.slow();
  const { devices } = await openHouse(page);

  for (const view of ['Onde quebrar', '3D', 'Arquitetura', 'Quadro e materiais', 'Dimensionar e normas', 'Planta']) {
    await page.getByRole('tab', { name: view, exact: true }).click();
    await audit(page, view);
  }

  for (const kind of ['outlet', 'light', 'switch', 'appliance']) {
    await pick(page, devices.find((device) => device.kind === kind)!.id);
    await audit(page, kind);
    await page.keyboard.press('Escape');
  }
});

test('the keyboard alone opens an example and closes the dialog', async ({ page }) => {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Exemplos', exact: true });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('outline-style', 'solid');
});

test('typing in a field never fires a shortcut', async ({ page }) => {
  await openHouse(page);
  const name = page.locator('.inspector').getByLabel('Nome', { exact: true }).first();
  await name.fill('');
  await name.pressSequentially('wxdlt');
  await expect(name).toHaveValue('wxdlt');
  await expect(page.getByRole('button', { name: 'Selecionar', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
