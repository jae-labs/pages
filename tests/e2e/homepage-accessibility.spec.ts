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

test('declining optional cookies keeps the notice dismissed after reload', async ({ page }) => {
  await page.goto('/');

  const decline = page.getByRole('button', { name: 'Decline', exact: true });
  const accept = page.getByRole('button', { name: 'Accept', exact: true });
  await expect(decline).toBeVisible();
  await expect(accept).toBeVisible();

  await decline.press('Enter');
  await expect(decline).toBeHidden();
  await expect(accept).toBeHidden();

  await page.reload();
  await expect(page.getByRole('main')).toBeVisible();
  await expect(decline).toBeHidden();
  await expect(accept).toBeHidden();
});

test('a failed consent write does not prevent declining or enable tracking on Astro page-load', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'cookie-consent' && value === 'rejected') {
        throw new DOMException('Storage is full', 'QuotaExceededError');
      }
      setItem.call(this, key, value);
    };
  });

  await page.goto('/');
  const decline = page.getByRole('button', { name: 'Decline', exact: true });
  await expect(decline).toBeVisible();
  await decline.press('Enter');
  await expect(decline).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('cookie-consent'))).toBeNull();

  await page.evaluate(() => {
    localStorage.setItem('cookie-consent', 'accepted');
    document.dispatchEvent(new Event('astro:page-load'));
  });
  await expect(decline).toBeHidden();
  await expect(page.locator('script[src*="googletagmanager.com"]')).toHaveCount(0);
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

test('opened chat exposes named controls and valid ARIA', async ({ page }) => {
  await page.goto('/');

  const launcher = page.getByRole('button', { name: 'Open lui.z clone chat' });
  await launcher.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible();

  await expectNoAxeViolations(new AxeBuilder({ page })
    .include('#chat-panel')
    .withRules(['label', 'button-name', 'aria-valid-attr', 'aria-valid-attr-value']));
});

test('closing chat with the keyboard returns focus to the launcher', { tag: '@keyboard-smoke' }, async ({ page }) => {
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
  await expect(launcher).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(composer).toBeFocused();
});

test('an open chat locks scrolling only on mobile and preserves other scroll locks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const body = page.locator('body');
  const launcher = page.getByRole('button', { name: 'Open lui.z clone chat' });
  const close = page.getByRole('button', { name: 'Close lui.z clone chat' });
  await expect(body).toHaveCSS('overflow-y', 'auto');

  await launcher.press('Enter');
  await expect(close).toBeVisible();
  await expect(body).toHaveCSS('overflow-y', 'hidden');

  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(close).toBeVisible();
  await expect(body).toHaveCSS('overflow-y', 'auto');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(close).toBeVisible();
  await expect(body).toHaveCSS('overflow-y', 'hidden');

  // Model the independent body class used by the navigation drawer.
  await body.evaluate((element) => element.classList.add('overflow-hidden'));
  await close.press('Enter');
  await expect(close).toBeHidden();
  await expect(body).toHaveCSS('overflow-y', 'hidden');

  await body.evaluate((element) => element.classList.remove('overflow-hidden'));
  await expect(body).toHaveCSS('overflow-y', 'auto');
});

test.describe('benchmark scores without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the built homepage exposes real reasoning scores without scripts', async ({ page }) => {
    await page.goto('/');

    const table = page.locator('#benchmarks').getByRole('table');
    const flagship = table.getByRole('row', { name: /lui\.z v3\.7 Pro/ });
    const camelid = table.getByRole('row', { name: /Camelid 3\.3-Instruct/ });
    await expect(flagship.getByRole('cell', { name: '99.2%', exact: true })).toBeVisible();
    await expect(camelid.getByRole('cell', { name: '72.1%', exact: true })).toBeVisible();
  });
});

test('reduced motion shows the benchmark score and full bar without transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  const flagship = page.locator('#benchmarks').getByRole('row', { name: /lui\.z v3\.7 Pro/ });
  await flagship.scrollIntoViewIfNeeded();
  await expect(flagship.getByRole('cell', { name: '99.2%', exact: true })).toBeVisible();
  const bar = flagship.locator('[data-benchmark-bar]');
  await expect(bar).toHaveAttribute('style', /width:\s*99\.2%/);
  await expect(bar).toHaveCSS('transition-duration', '0s');
});

test.describe('mobile navigation keyboard flow', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the collapsed drawer is skipped by Tab and hidden from assistive technology', async ({ page }) => {
    await page.goto('/');

    const toggle = page.getByRole('button', { name: 'Toggle navigation menu' });
    const firstItem = page.locator('#nav-menu a[href="/#features"]');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.focus();
    await page.keyboard.press('Tab');
    await expect(firstItem).not.toBeFocused();
    const ax = await page.context().newCDPSession(page);
    const { nodes } = await ax.send('Accessibility.getFullAXTree');
    expect(nodes.some(({ ignored, role, name }) =>
      !ignored && role?.value === 'dialog' && name?.value === 'Mobile Navigation'
    )).toBe(false);
    await ax.detach();
  });

  test('Escape from a drawer link closes the navigation and restores focus', async ({ page }) => {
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
    await expect(toggle).toBeFocused();
  });
});

for (const opener of ['search button', 'keyboard shortcut'] as const) {
  test(`Escape returns focus to the ${opener} origin after an in-page search`, async ({ page }) => {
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
    await expect(origin).toBeFocused();
  });
}
