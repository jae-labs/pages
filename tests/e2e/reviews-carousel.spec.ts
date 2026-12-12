import { expect, test } from '@playwright/test';

test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );
});

test('review arrows and slide buttons work with the keyboard and keep focus', async ({ page }) => {
  const now = new Date('2026-01-01T12:00:00Z');
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(now.getTime() + 1_000));
  await page.goto('/');

  const reviews = page.locator('#reviews');
  const track = reviews.locator('#review-track');
  const previous = reviews.getByRole('button', { name: 'Previous review' });
  const next = reviews.getByRole('button', { name: 'Next review' });
  await expect(track).toHaveAttribute('style', /translateX\(0%\)/);

  await next.press('Enter');
  await expect(next).toBeFocused();
  await expect(track).not.toHaveAttribute('style', /translateX\(0%\)/);

  await previous.press('Enter');
  await expect(previous).toBeFocused();
  await expect(track).toHaveAttribute('style', /translateX\(0%\)/);

  const third = reviews.getByRole('button', { name: 'Go to slide 3' });
  await third.press('Enter');
  await expect(third).toBeFocused();
  await expect(track).toHaveAttribute('style', /translateX\(-200%\)/);
});
