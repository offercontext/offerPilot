import { expect, it } from 'vitest';
import type { ProxyOptions, UserConfig } from 'vite';
import viteConfig from '../../../vite.config';

const rules = (viteConfig as UserConfig).server!.proxy!;
function match(path: string): ProxyOptions {
  const rule = Object.entries(rules).find(([pattern]) => pattern.startsWith('^')
    ? new RegExp(pattern).test(path) : path.startsWith(pattern));
  if (!rule || typeof rule[1] === 'string') throw new Error('Expected an explicit API proxy rule');
  return rule[1];
}

it('preserves the browser Host for guarded strategy routes without changing Origin', () => {
  for (const path of [
    '/api/applications/3/outcomes/9/strategy',
    '/api/applications/3/outcomes/9/strategy/feedback-advice',
    '/api/applications/3/outcomes/9/strategy/target-snapshots',
  ]) {
    const rule = match(path);
    expect(rule).toMatchObject({ target: 'http://localhost:8080', changeOrigin: false });
    expect(rule.headers).toBeUndefined();
    expect(rule.rewrite).toBeUndefined();
    expect(rule.configure).toBeUndefined();
  }
});

it('keeps the generic API proxy behavior outside the guarded scope', () => {
  for (const path of ['/api/applications/3/outcomes/9', '/api/applications/3/outcomes/9/strategy-other',
    '/api/application-strategy/review', '/api/settings']) {
    expect(match(path)).toMatchObject({ target: 'http://localhost:8080', changeOrigin: true });
  }
});
