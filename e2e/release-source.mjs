// Run in the e2e workspace after installing its locked Playwright dependency.
import { chromium, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function checkOffer(page, origin, revision, bytes) {
  const url = origin + '/source/' + revision + '.tar.gz';
  const response = await page.goto(origin + '/auth/login');
  expect(response.ok()).toBe(true);
  await page.locator('summary').filter({ hasText: '· Source' }).click();
  const link = page.getByRole('link', { name: 'Download deployed source (AGPL-3.0)' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', url);
  const archive = await page.request.get(url, { maxRedirects: 0 });
  expect(archive.status()).toBe(200);
  const digest = input => createHash('sha256').update(input).digest('hex');
  expect(digest(await archive.body())).toBe(digest(bytes));
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { STAGE_HOST, STAGE_COMMIT, STAGE_SOURCE_DIR } = process.env;
  if (!/^staging[.-][a-z0-9.-]+$/.test(STAGE_HOST || '') || !/^[0-9a-f]{40}$/.test(STAGE_COMMIT || ''))
    throw new Error('Provide a staging host and commit');
  const bytes = await readFile(resolve(STAGE_SOURCE_DIR, STAGE_COMMIT + '.tar.gz'));
  const browser = await chromium.launch();
  try {
    await checkOffer(await browser.newPage(), 'https://' + STAGE_HOST, STAGE_COMMIT, bytes);
    console.log('Signed-out source check passed', STAGE_COMMIT);
  } finally {
    await browser.close();
  }
}
