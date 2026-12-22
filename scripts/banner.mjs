// Renders docs/banner/banner.html to docs/banner.jpg, using the current phone screenshots.
//
//   npx -y -p playwright node scripts/banner.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const docs = new URL('../docs/', import.meta.url);

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 640 },
  deviceScaleFactor: 2,
});
await page.goto(new URL('banner/banner.html', docs).href, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({
  path: fileURLToPath(new URL('banner.jpg', docs)),
  type: 'jpeg',
  quality: 88,
});
await browser.close();
