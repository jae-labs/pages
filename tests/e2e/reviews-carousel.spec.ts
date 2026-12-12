import { expect, test } from '@playwright/test';

test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );
});

test('only the active review link is reachable and the controls keep focus', async ({ page }) => {
  await page.goto('/');

  const reviews = page.locator('#reviews');
  const renderedLinks = reviews.locator('#review-track a');
  const accessibleLink = reviews.getByRole('link');
  const previous = reviews.getByRole('button', { name: 'Previous review' });
  const next = reviews.getByRole('button', { name: 'Next review' });

  await expect(accessibleLink).toHaveCount(1);
  await expect(accessibleLink).toHaveText(await renderedLinks.first().innerText(), { useInnerText: true });
  await accessibleLink.focus();
  await page.keyboard.press('Tab');
  await expect(previous).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await expect(accessibleLink).toHaveCount(1);
  await expect(accessibleLink).toHaveText(await renderedLinks.nth(1).innerText(), { useInnerText: true });

  await previous.press('Enter');
  await expect(previous).toBeFocused();
  await expect(accessibleLink).toHaveText(await renderedLinks.first().innerText(), { useInnerText: true });

  const third = reviews.getByRole('button', { name: 'Go to slide 3' });
  await third.press('Enter');
  await expect(third).toBeFocused();
  await expect(accessibleLink).toHaveText(await renderedLinks.nth(2).innerText(), { useInnerText: true });
});

test('waiting does not move a focused review away', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');

  const track = page.locator('#review-track');
  const first = track.locator('a').first();
  await expect(track).toHaveAttribute('style', /translateX\(0%\)/);
  await first.focus();
  await expect(first).toBeFocused();

  await page.clock.fastForward(7000);
  await expect(track).toHaveAttribute('style', /translateX\(0%\)/);
  await expect(first).toBeFocused();
});

test.describe('reviews without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the built page exposes only its initially visible review link', async ({ page }) => {
    await page.goto('/');

    const reviews = page.locator('#reviews');
    const first = reviews.locator('#review-track a').first();
    await expect(reviews.getByRole('link')).toHaveCount(1);
    await expect(reviews.getByRole('link')).toHaveText(await first.innerText(), { useInnerText: true });
  });
});
