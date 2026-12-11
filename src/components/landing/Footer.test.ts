import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const footerComponent = readFileSync(
  resolve(process.cwd(), 'src', 'components', 'landing', 'Footer.astro'),
  'utf8',
);

const discovery = readFileSync(resolve(process.cwd(), 'public', 'llms.txt'), 'utf8');
const publicLinks = new Map(
  [...discovery.matchAll(/^\s*- \[([^\]]+)\]\((https:\/\/[^)]+)\):/gm)].map(([, label, url]) => [label, url]),
);

describe('Footer component contract', () => {
  test('preserves the disclaimer and public profile links', () => {
    expect(footerComponent).toContain('The views, content, jokes, and questionable benchmarks here are entirely my own');
    for (const label of ['GitHub', 'LinkedIn', 'Buy Me a Coffee', 'Pingdom Status', 'Status Page']) {
      const url = publicLinks.get(label);
      expect(url !== undefined && footerComponent.includes(`href="${url}"`), label).toBe(true);
    }
    expect(footerComponent).not.toContain('join.slack.com');
  });

  test('keeps the icon imports inside the dedicated footer component', () => {
    expect(footerComponent).toContain("import GitHubIcon from '../icons/GitHubIcon.astro';");
    expect(footerComponent).toContain("import LinkedInIcon from '../icons/LinkedInIcon.astro';");
    expect(footerComponent).toContain("import IncidentIoIcon from '../icons/IncidentIoIcon.astro';");
    expect(footerComponent).toContain("import PingdomIcon from '../icons/PingdomIcon.astro';");
    expect(footerComponent).toContain("import { Coffee } from '@lucide/astro';");
  });
});
