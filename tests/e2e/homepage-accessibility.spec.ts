import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

async function expectNoAxeViolations(builder: AxeBuilder): Promise<void> {
  const { violations } = await builder.analyze();
  expect(violations.map(({ id, help, nodes }) => ({
    id,
    help,
    elements: nodes.map(({ target }) => target)
  }))).toEqual([]);
}

test.beforeEach(async ({ context, baseURL }) => {
  // Preview serves the static build. Keep analytics, media, and other third parties out of the smoke test.
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );
});

test('the built homepage has a named, navigable document structure', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole('main')).toBeVisible();

  const sections = await page.getByRole('navigation', { name: 'Main Navigation' })
    .locator('a[href^="/#"]').evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).hash));
  expect(sections.length).toBeGreaterThan(0);
  for (const hash of sections) {
    await expect(page.locator(hash)).toHaveCount(1);
  }

  await expectNoAxeViolations(new AxeBuilder({ page })
    .withRules([
      'document-title',
      'html-has-lang',
      'html-lang-valid',
      'landmark-one-main',
      'button-name',
      'link-name',
      'image-alt'
    ]));
});

test('footer links reach the destinations published in llms.txt', async ({ page }) => {
  await page.goto('/');
  const footer = page.getByRole('contentinfo');
  const discovery = readFileSync('public/llms.txt', 'utf8');
  const links = new Map(
    [...discovery.matchAll(/^\s*- \[([^\]]+)\]\((https:\/\/[^)]+)\):/gm)].map(([, label, url]) => [label, url]),
  );
  for (const label of ['GitHub', 'LinkedIn', 'Buy Me a Coffee', 'Pingdom Status', 'Status Page']) {
    const url = links.get(label);
    if (!url) throw new Error(`Missing discovery link for ${label}`);
    await expect(footer.locator(`a[href="${url}"]`)).toBeVisible();
  }
  await expect(footer.locator('a[href*="join.slack.com"]')).toHaveCount(0);
});

test('the poster starts loading the HLS stream only after play', async ({ page }) => {
  const streams: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.m3u8')) streams.push(request.url());
  });
  await page.goto('/');
  const play = page.getByRole('button', { name: /Play promotional video/ });
  await expect(play).toBeVisible();
  expect(streams).toEqual([]);
  await play.click();
  await expect.poll(() => streams.length).toBeGreaterThan(0);
  await expect(play).toBeHidden();
});

test('declining optional cookies keeps the notice dismissed after reload', async ({ page }) => {
  await page.goto('/');

  const decline = page.getByRole('button', { name: 'Decline', exact: true });
  const accept = page.getByRole('button', { name: 'Accept', exact: true });
  await expect(decline).toBeVisible();
  await expect(accept).toBeVisible();

  await expect(page.getByRole('link', { name: 'Google Analytics' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'PostHog' })).toBeVisible();
  await decline.press('Enter');
  await expect(decline).toBeHidden();
  await expect(accept).toBeHidden();

  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(decline).toBeHidden();
  await expect(accept).toBeHidden();
});

test('accepting optional cookies keeps the notice dismissed after navigating and reloading', async ({ page }) => {
  await page.goto('/');

  const accept = page.getByRole('button', { name: 'Accept', exact: true });
  const decline = page.getByRole('button', { name: 'Decline', exact: true });
  await expect(accept).toBeVisible();
  await accept.press('Enter');
  await expect(accept).toBeHidden();
  await expect(decline).toBeHidden();

  await page.getByRole('link', { name: 'Network Tools', exact: true }).click();
  await expect(page).toHaveURL(/\/tools\/?$/);
  await expect(page.getByRole('main').getByTitle(/Network Tools$/)).toBeVisible();
  await expect(accept).toBeHidden();
  await expect(decline).toBeHidden();

  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(accept).toBeHidden();
  await expect(decline).toBeHidden();
});

test('the Network Tools shortcut still works after Back and preserves a cookie decline', async ({ page }) => {
  await page.goto('/');
  const decline = page.getByRole('button', { name: 'Decline', exact: true });
  await expect(decline).toBeVisible();
  await decline.press('Enter');
  await expect(decline).toBeHidden();

  const homeUrl = page.url();
  const chat = page.locator('#lui-z-chat');
  await expect(chat).toHaveCount(1);
  const toolsFrame = page.getByRole('main').getByTitle(/Network Tools$/);

  await page.keyboard.press('Control+j');
  await expect(page).toHaveURL(/\/tools\/?$/);
  await expect(toolsFrame).toBeVisible();
  await expect(chat).toHaveCount(0);
  await expect(decline).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(homeUrl);
  await expect(chat).toHaveCount(1);
  await expect(page.locator('#benchmarks').getByRole('table')).toBeVisible();
  await expect(decline).toBeHidden();

  await page.keyboard.press('Control+j');
  await expect(page).toHaveURL(/\/tools\/?$/);
  await expect(toolsFrame).toBeVisible();
  await expect(chat).toHaveCount(0);
  await expect(decline).toBeHidden();
});

test('opened chat exposes named controls and valid ARIA', async ({ page }) => {
  await page.goto('/');

  const launcher = page.getByRole('button', { name: 'Open lui.z clone chat' });
  await launcher.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  await expect(page.locator('#chat-log')).toHaveAttribute('aria-live', 'polite');
  await page.getByText(/Disclaimer: Read before sharing/).click();
  await expect(page.getByText(/Do not share secrets/)).toBeVisible();
  await expect(page.locator('script[src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]')).toHaveCount(1);

  await expectNoAxeViolations(new AxeBuilder({ page })
    .include('#chat-panel')
    .withRules(['label', 'button-name', 'aria-valid-attr', 'aria-valid-attr-value']));
});

test('opens, closes and reopens chat with the keyboard', { tag: '@keyboard-smoke' }, async ({ page }) => {
  await page.goto('/');

  const launcher = page.getByRole('button', { name: 'Open lui.z clone chat' });
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const close = page.getByRole('button', { name: 'Close lui.z clone chat' });

  await launcher.press('Enter');
  await expect(launcher).toHaveAttribute('aria-expanded', 'true');
  await expect(composer).toBeFocused();

  await close.press('Enter');
  await expect(composer).toBeHidden();
  await expect(launcher).toHaveAttribute('aria-expanded', 'false');

  await launcher.press('Enter');
  await expect(composer).toBeFocused();
});

test('opening and closing chat at mobile width controls body scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const body = page.locator('body');
  const launcher = page.getByRole('button', { name: 'Open lui.z clone chat' });
  const close = page.getByRole('button', { name: 'Close lui.z clone chat' });
  await expect(body).toHaveCSS('overflow-y', 'auto');

  await launcher.press('Enter');
  await expect(close).toBeVisible();
  await expect(body).toHaveCSS('overflow-y', 'hidden');

  await close.press('Enter');
  await expect(close).toBeHidden();
  await expect(body).toHaveCSS('overflow-y', 'auto');
});

test('benchmark labels show the published scores when the table is viewed', async ({ page }) => {
  await page.goto('/');

  const table = page.locator('#benchmarks').getByRole('table');
  await table.scrollIntoViewIfNeeded();
  const flagship = table.getByRole('row', { name: /lui\.z v3\.7 Pro/ });
  const camelid = table.getByRole('row', { name: /Camelid 3\.3-Instruct/ });
  await expect(flagship.getByRole('cell', { name: '99.2%', exact: true })).toBeVisible();
  await expect(camelid.getByRole('cell', { name: '72.1%', exact: true })).toBeVisible();
});

test.describe('mobile navigation keyboard flow', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Escape from a drawer link closes the navigation', async ({ page }) => {
    await page.goto('/');

    const toggle = page.getByRole('button', { name: 'Toggle navigation menu' });
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const drawer = page.getByRole('dialog', { name: 'Mobile Navigation' });
    const firstItem = drawer.getByRole('link', { name: 'Features', exact: true });
    await page.keyboard.press('Tab');
    await expect(firstItem).toBeFocused();

    await firstItem.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  test('keyboard selection leaves the mobile drawer and restores page scrolling', { tag: '@keyboard-smoke' }, async ({ page }) => {
    await page.goto('/');

    const body = page.locator('body');
    const toggle = page.getByRole('button', { name: 'Toggle navigation menu' });
    const drawer = page.getByRole('dialog', { name: 'Mobile Navigation' });
    const features = drawer.getByRole('link', { name: 'Features', exact: true });

    await expect(body).toHaveCSS('overflow-y', 'auto');
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(body).toHaveCSS('overflow-y', 'hidden');

    await expect(features).toBeInViewport();
    await features.press('Enter');
    await expect(page).toHaveURL(/\/#features$/);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(body).toHaveCSS('overflow-y', 'auto');
  });
});

for (const opener of ['search button', 'keyboard shortcut'] as const) {
  test(`search opens from the ${opener} and Escape closes it`, async ({ page }) => {
    await page.goto('/');

    const origin = opener === 'search button'
      ? page.getByRole('button', { name: 'Search', exact: true })
      : page.getByRole('link', { name: 'Network Tools', exact: true });
    await origin.focus();
    await expect(origin).toBeFocused();
    await origin.press(opener === 'search button' ? 'Enter' : 'Control+k');

    const input = page.locator('#search-input');
    await expect(input).toBeFocused();
    await page.getByRole('main').evaluate((main) => {
      const fixture = document.createElement('p');
      fixture.textContent = 'Local search sample. Local search sample.';
      main.append(fixture);
    });
    await input.fill('Local search sample');
    const counter = page.locator('#search-counter');
    await expect(counter).toHaveText('1 / 2');
    await input.press('Enter');
    await expect(counter).toHaveText('2 / 2');

    await input.press('Escape');
    await expect(input).toBeHidden();
  });
}

test('in-page search recovers from incomplete syntax and clears stale results', async ({ page }) => {
  await page.goto('/');
  const sample = 'Search fixture [draft] found. Search fixture [draft] repeated.';
  await page.getByRole('main').evaluate((main, text) => {
    const paragraph = document.createElement('p');
    paragraph.id = 'local-search-fixture';
    paragraph.textContent = text;
    main.append(paragraph);
  }, sample);

  await page.getByRole('button', { name: 'Search', exact: true }).press('Enter');
  const input = page.locator('#search-input');
  const counter = page.locator('#search-counter');
  const paragraph = page.locator('#local-search-fixture');
  const matches = paragraph.locator('mark');

  // A user can pause midway through typing a bracketed phrase.
  await input.fill('[draft');
  await expect(counter).toHaveText('1 / 2');
  await expect(matches).toHaveText(['[draft', '[draft']);

  await input.fill('not-present-in-this-search-fixture');
  await expect(counter).toBeHidden();
  await expect(matches).toHaveCount(0);
  await expect(paragraph).toHaveText(sample);

  await input.fill('found');
  await expect(counter).toHaveText('1 / 1');
  await expect(matches).toHaveText('found');

  await input.clear();
  await expect(counter).toBeHidden();
  await expect(matches).toHaveCount(0);
  await expect(paragraph).toHaveText(sample);
});
