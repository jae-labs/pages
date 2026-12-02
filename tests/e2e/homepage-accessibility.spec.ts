import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('the built homepage has a named, navigable document structure', async ({ context, page, baseURL }) => {
  // Preview serves the static build. Keep analytics, media, and other third parties out of the smoke test.
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );

  const response = await page.goto('/');
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole('main')).toBeVisible();

  const { violations } = await new AxeBuilder({ page })
    .withRules([
      'document-title',
      'html-has-lang',
      'html-lang-valid',
      'landmark-one-main',
      'button-name',
      'link-name',
      'image-alt'
    ])
    .analyze();

  expect(violations.map(({ id, help, nodes }) => ({
    id,
    help,
    elements: nodes.map(({ target }) => target)
  }))).toEqual([]);
});
