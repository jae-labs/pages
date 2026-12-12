import { expect, test } from '@playwright/test';

test('the failover demo shows its final state without animation in reduced motion', async ({ context, page, baseURL }) => {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort()
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');

  const demo = page.locator('#subagents');
  const title = demo.locator('h2');
  const firstLog = demo.getByText('[OK] LUI.Z & NIKOLA COLLABORATING ON PROJECT NORTH STAR', { exact: true });
  const lastLog = demo.getByText('[INFO] BI-DIRECTIONAL SYNC RESTORED...', { exact: true });
  await expect(firstLog).toHaveCSS('animation-name', 'log-reveal-1');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => demo.evaluate((element) =>
    element.getAnimations({ subtree: true }).map((animation) =>
      animation instanceof CSSAnimation ? animation.animationName : 'other animation')
  )).toEqual([]);
  expect(await title.evaluate((heading) => [
    getComputedStyle(heading, '::before').content,
    getComputedStyle(heading, '::after').content,
  ])).toEqual(['none', 'none']);
  await expect(firstLog).toHaveCSS('opacity', '1');
  await expect(lastLog).toHaveCSS('opacity', '1');
  await lastLog.scrollIntoViewIfNeeded();
  await expect(lastLog).toBeInViewport();
  expect(await lastLog.evaluate((line) => {
    const console = line.closest('.failover-console');
    return console !== null && line.getBoundingClientRect().bottom <= console.getBoundingClientRect().bottom;
  })).toBe(true);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(firstLog).toHaveCSS('animation-name', 'log-reveal-1');
  expect(await title.evaluate((heading) => [
    getComputedStyle(heading, '::before').animationName,
    getComputedStyle(heading, '::after').animationName,
  ])).toEqual(['glitch-anim', 'glitch-anim2']);
});
