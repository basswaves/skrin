/**
 * Pictures Skrin has saved are its own files, though Windows and Android give them an
 * http address: they show in Keep everything on this computer and with a proxy on
 * (INBOX 122), and one from the internet is still never asked for directly.
 */
import { expect, test } from './test';
import { homeReady, prepare } from './profiles';

for (const system of ['windows', 'android']) {
  for (const [name, key, value] of [
    ['Keep everything on this computer', 'keep_on_device', '1'],
    ['a proxy', 'proxy_enabled', 'on'],
  ]) {
    test(`${system}, ${name} on: saved posters show`, async ({ page }) => {
      const outside: string[] = [];
      await page.route(/^http:\/\/thumb\.localhost\//, (r) =>
        r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"/>' })
      );
      await prepare(page, 'keyboard', { kinemaMockSystem: system, kinemaMockTitles: '6', kinemaMockSmallCopies: '1' });
      await page.goto('/');
      await homeReady(page);
      await page.evaluate(
        async ([k, v]) => {
          const [api, offline, proxy] = ['/src/metadata/api.ts', '/src/net/offline.ts', '/src/net/proxy.ts'];
          await (await import(/* @vite-ignore */ api)).setSetting(k, v);
          (await import(/* @vite-ignore */ offline)).offlineChanged();
          (await import(/* @vite-ignore */ proxy)).proxyChanged();
        },
        [key, value]
      );
      page.on('request', (r) => {
        if (/^https?:/.test(r.url()) && !/^http:\/\/(127\.0\.0\.1|localhost|thumb\.localhost)[:/]/.test(r.url())) outside.push(r.url());
      });
      await page.locator('nav button', { hasText: 'Movies' }).first().click();
      const saved = page.locator('.card img[src^="http://thumb.localhost/"]');
      await expect(saved).toHaveCount(6);
      await expect
        .poll(() => saved.evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length))
        .toBe(6);
      expect(outside).toEqual([]);
    });
  }
}
