import { test, expect } from '@playwright/test';

test('only unfinished workspaces with settings update access see setup', async ({ page }) => {
  const self = page.waitForResponse(r => r.ok() && new URL(r.url()).pathname.endsWith('/user/self'));
  const roles = page.waitForResponse(r => r.ok() && new URL(r.url()).pathname.endsWith('/settings/roles/me'));
  await page.goto('/setup');
  const user = await (await self).json();
  const role = await (await roles).json();
  const canFinish = role.isSuperAdmin ||
    role.permissions.some((p: string) => p === 'settings:update' || p === 'settings:manage');

  if (user.setupCompleted || !canFinish) {
    await expect(page).toHaveURL(/\/dashboard(?:[?#]|$)/);
  } else {
    await expect(page.getByRole('button', { name: /finish setup/i })).toBeEnabled();
    await expect(page).toHaveURL(/\/setup(?:[?#]|$)/);
  }
});

test('free SaaS dashboard opens without AI requests', async ({ page }) => {
  test.skip(test.info().project.name !== 'free', 'Requires a free workspace');
  const calls: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/\/(settings\/ai|ai\/usage|copilot|media\/tools\/status|dashboard\/daily-brief)(\/|$)/.test(path)) {
      calls.push(path);
    }
  });
  const self = page.waitForResponse(r => r.ok() && new URL(r.url()).pathname.endsWith('/user/self'));
  await page.goto('/dashboard');
  const user = await (await self).json();
  test.skip(!user.saasMode, 'SaaS mode disabled');
  expect(user.paidCoverage).toBe(false);
  await expect(page.getByText(/Daily brief · Paid plan preview/)).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard(?:[?#]|$)/);
  expect(calls).toEqual([]);
});
