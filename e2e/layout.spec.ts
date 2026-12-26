import { expect, test } from './support';

for (const width of [320, 375, 768, 1280, 1440]) {
  test(`nothing spills sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });

    for (const [hash, drawing] of [['circuitos', 'canvas.board'], ['casa', '.plan']]) {
      await page.goto(`/#${hash}`);
      await expect(page.locator(drawing)).toBeVisible();
      const { width: drawn, height } = (await page.locator(drawing).boundingBox())!;
      expect(drawn, hash).toBeGreaterThan(200);
      expect(height, hash).toBeGreaterThan(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), hash).toBeLessThanOrEqual(width);
    }
  });
}
