import { statSync } from 'node:fs';
import { expect, test } from './support';

test('exports: files of the circuit and of the house', async ({ page }) => {
  await page.goto('/');

  for (const [hash, names] of [['', ['Projeto (JSON)', 'Lista de peças (CSV)', 'Netlist SPICE (.cir)', 'Osciloscópio (CSV)', 'Imagem do esquema (PNG)', 'Modelo 3D (GLB)', 'Imagem 3D (PNG)']], ['#house', ['Projeto (JSON)', 'Circuitos (CSV)', 'Eletrodutos e fios (CSV)', 'Onde quebrar (CSV)', 'Materiais (CSV)', 'Planta (SVG)', 'Planta (PNG)', 'Imagem 3D (PNG)', 'Modelo 3D (GLB)', 'Arquitetura (PNG)', 'Arquitetura (GLB)']]] as [string, string[]][]) {
    await page.goto(`/${hash}`);
    await page.getByRole('button', { name: 'Exportar' }).click();

    for (const name of names) {
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.locator('.exports').getByRole('button', { name, exact: true }).click()]);
      const { size } = statSync(await file.path());
      expect(size, `${hash} ${name}`).toBeGreaterThan(name.includes('GLB') || name.includes('PNG') ? 5000 : 150);
    }

    await page.keyboard.press('Escape');
  }
});
