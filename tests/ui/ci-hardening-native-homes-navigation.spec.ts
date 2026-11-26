import { expect, test } from '@playwright/test';
import { nativeNavigationScript } from '../../lib/native/routes';
import { detailCopy } from '../../lib/copy/detail';
import { appOrigin } from './env.mjs';
import { seedHousehold } from './session';

type RoutingWindow = Window & {
  nativeRscAttempts: number;
  nativeHistoryHints: number;
  next: { router: { push(href: string): void; prefetch(href: string, options: { kind: 'full' }): void } };
};

function installNativeChannel() {
  const scope = window as unknown as RoutingWindow;
  scope.nativeHistoryHints = 0;
  window.ReactNativeWebView = { postMessage(value: string) {
    if (JSON.parse(value).type === 'history') scope.nativeHistoryHints++;
  } };
}

// Observe calls above the actual shim; every unhandled fetch still uses real network I/O.
function observeNativeFetches(path: string) {
  const scope = window as unknown as RoutingWindow;
  scope.nativeRscAttempts = 0;
  const fetchPage = window.fetch;
  window.fetch = function(input, init) {
    const request = input instanceof Request ? input : null;
    const url = new URL(request?.url ?? String(input), window.location.href);
    if (url.pathname === path && new Headers(init?.headers ?? request?.headers).get('RSC') === '1') scope.nativeRscAttempts++;
    return fetchPage.apply(this, [input, init]);
  };
}

test.describe('docs/specs/native-apps.md · native homes routing and request-budget hardening with the real Next router', () => {
  for (const action of ['Back link', 'bridge push', 'router push'] as const) {
    test(`${action} reaches only the native document boundary and prefetch never navigates`, async ({ browser }) => {
      const seeded = await seedHousehold();
      const homes = `/s/${seeded.searchId}`;
      const detail = `${homes}/homes/${seeded.homeId}`;
      const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone) RealtiApp/0.2.0 (4)', serviceWorkers: 'block' });
      try {
        await context.addCookies([{ ...seeded.cookies.buyer, domain: new URL(appOrigin).hostname, path: '/', httpOnly: true, sameSite: 'Lax', secure: process.env.NODE_ENV === 'production' }]);
        // Install the channel before the wrapper in one script; preload-script
        // ordering must not decide whether the history wrapper is exercised.
        await context.addInitScript({ content: `(${installNativeChannel.toString()})(); ${nativeNavigationScript(appOrigin)}; (${observeNativeFetches.toString()})(${JSON.stringify(homes)});` });
        const page = await context.newPage();
        const homesRequests: string[] = [];
        const nativeDestinations: string[] = [];
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        // The native channel and top-frame boundary are mocked. Homes RSC requests
        // continue, so a broken shim reaches the real local server.
        await page.route('**/*', async route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== appOrigin) return route.abort();
          if (url.pathname === homes) {
            if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
              nativeDestinations.push(url.pathname + url.search);
              return route.abort('aborted');
            }
            homesRequests.push(request.method());
          }
          return route.continue();
        });
        await page.goto(detail);
        await expect.poll(() => page.evaluate(() => typeof window.__realti?.navigate)).toBe('function');
        await expect.poll(() => page.evaluate(() => (window as unknown as RoutingWindow).nativeHistoryHints)).toBeGreaterThan(0);
        await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: detailCopy.backToHomes, exact: true })).toBeVisible();
        const originalDocument = await page.evaluate(() => { document.documentElement.dataset.nativeRoutingProof = 'original'; return location.href; });
        // Next intentionally disables router.prefetch in dev. The production
        // proof must observe an actual RSC attempt to avoid a vacuous assertion.
        await page.evaluate(href => (window as unknown as RoutingWindow).next.router.prefetch(href, { kind: 'full' }), homes);
        if (process.env.NODE_ENV === 'production') await expect.poll(() => page.evaluate(() => (window as unknown as RoutingWindow).nativeRscAttempts)).toBeGreaterThan(0);
        await page.waitForLoadState('networkidle');
        await expect(page).toHaveURL(originalDocument);
        expect(nativeDestinations).toEqual([]);
        expect(homesRequests).toEqual([]);

        if (action === 'Back link') await page.getByRole('link', { name: detailCopy.backToHomes, exact: true }).click({ noWaitAfter: true });
        else if (action === 'bridge push') await page.evaluate(href => window.__realti?.navigate(href, 'push'), homes);
        else await page.evaluate(href => (window as unknown as RoutingWindow).next.router.push(href), homes);
        await expect.poll(() => nativeDestinations).toEqual([homes]);
        expect(homesRequests).toEqual([]);
        await expect(page).toHaveURL(originalDocument);
        expect(await page.evaluate(() => document.documentElement.dataset.nativeRoutingProof)).toBe('original');
        expect(errors).toEqual([]);
      } finally { await context.close(); }
    });
  }
});
