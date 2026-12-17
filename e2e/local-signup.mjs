// Only run against a disposable local instance. Creates a user and organization.
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';

const origin = 'http://localhost:4200';
const inbox = 'http://127.0.0.1:8025/api/v1';
const email = randomUUID() + '@postmill.test';
const password = randomUUID();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  let page = await browser.newPage();
  page.setDefaultTimeout(90000);
  const post = (path) =>
    page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url() === 'http://localhost:3000/auth/' + path,
    );
  async function submit(action) {
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(password);
    const [response] = await Promise.all([
      post(action),
      page.locator('form button[type=submit]').first().click(),
    ]);
    expect(response.ok()).toBe(true);
  }
  await page.goto(origin + '/auth');
  await page.locator('input[name=name]').fill('Local Tester');
  await page.locator('input[name=company]').fill('Local Test');
  await submit('register');
  let id;
  await expect
    .poll(
      async () => {
        const list = await (await page.request.get(inbox + '/messages')).json();
        id = list.messages.find((m) =>
          m.To.some((to) => to.Address === email),
        )?.ID;
        return Boolean(id);
      },
      { timeout: 30000 },
    )
    .toBe(true);
  const message = await (
    await page.request.get(inbox + '/message/' + id)
  ).json();
  const activation = message.HTML.match(
    /http:\/\/localhost:4200\/auth\/activate\/[\w.-]+/,
  )?.[0];
  if (!activation) throw Error('Missing local activation link');
  const [activated] = await Promise.all([
    post('activate'),
    page.goto(activation),
  ]);
  expect(activated.ok()).toBe(true);
  await page.close();
  page = await browser.newPage();
  page.setDefaultTimeout(90000);
  await page.goto(origin + '/auth/login');
  await submit('login');
  await page.waitForURL(
    (url) => url.origin === origin && !url.pathname.startsWith('/auth'),
  );
  console.log('Local signup, activation and login passed');
} finally {
  await browser.close();
}
