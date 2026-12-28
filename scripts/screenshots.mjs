// Takes the README screenshots from a running copy of the app with the sample account.
//
//   docker compose up -d
//   npx -y -p playwright node scripts/screenshots.mjs http://localhost:8080
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { sampleAccount } from './sample-account.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const origin = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const output = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const browser = await chromium.launch();
await mkdir(output, { recursive: true });

async function open(viewport, theme) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    colorScheme: theme,
    reducedMotion: 'reduce',
    timezoneId: 'UTC',
  });
  const page = await context.newPage();
  await page.goto(`${origin}/login`);
  await page.getByRole('tab', { name: 'Email' }).click();
  await page.locator('input[type=email]').fill(sampleAccount.email);
  await page.locator('input[type=password]').fill(sampleAccount.password);
  await page.keyboard.press('Enter');
  await page.waitForURL(/dashboard|onboarding/);
  return page;
}

async function shoot(page, path, name, prepare) {
  await page.goto(origin + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500); // charts animate in
  await prepare?.(page);
  await page.screenshot({ path: `${output}${name}.jpg`, type: 'jpeg', quality: 82 });
  console.log(name);
}

const openAutomation = (name) => async (page) => {
  await page.goto(`${origin}/automations`);
  await page
    .locator('h3, p, a, span')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .first()
    .waitFor();
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
    return (await res.json()).accessToken;
  });
  const automations = await (
    await fetch(`${origin}/api/automation`, { headers: { Authorization: `Bearer ${token}` } })
  ).json();
  await page.goto(`${origin}/automations/${automations.find((a) => a.name === name).id}`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
};

for (const theme of ['light', 'dark']) {
  const suffix = theme === 'dark' ? '-dark' : '';

  const phone = await open(PHONE, theme);
  await shoot(phone, '/dashboard', `phone-dashboard${suffix}`);
  await shoot(phone, '/automations', `phone-automations${suffix}`);
  await shoot(phone, '/messages', `phone-messages${suffix}`);
  await shoot(phone, '/analytics', `phone-analytics${suffix}`);
  await phone.context().close();

  const desktop = await open(DESKTOP, theme);
  await shoot(desktop, '/dashboard', `desktop-dashboard${suffix}`);
  await shoot(desktop, '/automations', `desktop-automations${suffix}`);
  await shoot(
    desktop,
    '/automations',
    `desktop-builder${suffix}`,
    openAutomation('Free weekly planning guide'),
  );
  await shoot(desktop, '/messages', `desktop-messages${suffix}`);
  await shoot(desktop, '/analytics', `desktop-analytics${suffix}`);
  await desktop.context().close();
}

await browser.close();
