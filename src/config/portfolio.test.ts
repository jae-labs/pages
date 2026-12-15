import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { calendlyPopupUrl, plans, benchmarks, deploymentEntries, logos } from './portfolio';

describe('portfolio content', () => {
  test('benchmark scores stay within display bounds', () => {
    expect(benchmarks).not.toHaveLength(0);

    for (const model of benchmarks) {
      expect(model.reasoningAvg).toBeGreaterThanOrEqual(0);
      expect(model.reasoningAvg).toBeLessThanOrEqual(100);
    }
  });

  test('deployment history has one current entry and stable log identifiers', () => {
    expect(deploymentEntries.filter((entry) => entry.status === 'CURRENT')).toHaveLength(1);
    expect(new Set(deploymentEntries.map((entry) => entry.id)).size).toBe(deploymentEntries.length);

    for (const entry of deploymentEntries) {
      expect(entry.roles.length).toBeGreaterThan(0);
      expect(entry.url).toMatch(/^https:\/\//);
    }
  });

  test('plans share a public booking destination', () => {
    expect(plans.map((plan) => plan.name)).toEqual(['Community', 'Enterprise']);
    expect(new URL(calendlyPopupUrl).origin).toBe('https://calendly.com');
  });

  test('public company logo assets exist', () => {
    for (const logo of logos) {
      if (!logo.src.startsWith('/company-logos/')) continue;

      expect(existsSync(resolve(process.cwd(), 'public', logo.src.slice(1)))).toBe(true);
    }
  });
});
