// The examples that show what each command does
const { beforeReload, button, copied, expect, notice, test, view } = require('./app');

const article = (page, name) => page.getByRole('article', { name });
const commands = (page) => page.getByRole('navigation', { name: 'Examples' });

test('finds an example, runs it, and goes back to its ZPL', async ({ page }) => {
  await view(page, 'Examples').click();
  await page.getByLabel('Search the examples').fill('nothing like this');
  await expect(page.getByText('There is no example for this.')).toBeVisible();
  await page.getByLabel('Search the examples').fill('host status');
  await commands(page).getByRole('button', { name: '~HS Host status' }).click();
  await expect(page).toHaveURL(/#examples\/host-status$/);

  const example = article(page, 'Host status');
  const zpl = example.getByLabel('ZPL of the example');
  await button(example, 'Run').click();
  await expect(example.getByText('030,0,0,1218')).toBeVisible();
  await zpl.fill("~HI it's");
  await zpl.press('ControlOrMeta+Enter');
  await expect(example.getByText('ZPL-EMULATOR')).toBeVisible();
  await button(example, 'Copy as a terminal command').click();
  expect((await copied(page))[0]).toMatch(/^printf '%s' '~HI it'\\''s' \| nc -w 1 127\.0\.0\.1 \d+$/);
  await button(example, 'Back to the example').click();
  await expect(zpl).toHaveValue('~HS');

  await view(page, 'Labels').click();
  await expect(page).not.toHaveURL(/#/);
});

test('plays the steps of a linked example, and restores the settings', async ({ open, server }) => {
  server.printer.configure({ zplPaperOut: true, density: '12' });
  await server.printer.print('^XA^FDwaits^FS^XZ');
  const page = await open('#examples/font');
  const example = article(page, 'Font');
  await button(example, 'Watch').click();
  await expect(page.getByRole('dialog')).toContainText('1 waiting label');
  await button(page.getByRole('dialog'), 'Watch').click();
  await expect(example.getByText(/^1 \/ \d$/)).toBeVisible();
  await expect.poll(() => String(server.printer.settings.zplPaperOut)).toBe('false');
  await button(example, 'Pause').click();
  await page.waitForTimeout(200); // the pause takes effect between two steps of the clock
  await button(example, 'Go on').click();
  const count = Number((await example.getByText(/^1 \/ \d$/).innerText()).split('/')[1]);
  for (let step = 1; step < count; step++) {
    await expect(example.getByText(new RegExp(`^${step} / `))).toBeVisible();
    await button(example, 'Next step').click();
    await expect(example.getByText(new RegExp(`^${step + 1} / `))).toBeVisible();
  }
  await expect(page.getByTitle('Open this label').first()).toBeVisible();
  await button(example, 'Stop').click();
  await expect(button(example, 'Watch')).toBeVisible();
  await expect.poll(() => String(server.printer.settings.zplPaperOut)).toBe('true');
  expect(server.printer.settings.density).toBe('12');
});

test('another example in the address opens it, also from another tab', async ({ open }) => {
  const page = await open('#examples/font');
  const follow = (id) => page.evaluate((hash) => (location.hash = hash), `#examples/${id}`);
  await expect(article(page, 'Font')).toBeVisible();
  await follow('label-home');
  await expect(article(page, 'Label home')).toBeVisible();
  await view(page, 'Labels').click();
  await follow('host-status');
  await expect(article(page, 'Host status')).toBeVisible();
  await follow('unknown'); // changes nothing
  await expect(article(page, 'Host status')).toBeVisible();
});

test('an example prints with an empty roll, and leaves it empty', async ({ open, server }) => {
  server.printer.refill(5, 0);
  await server.printer.print('^XA^POI^XZ');
  const page = await open('#examples/label-home');
  const example = article(page, 'Label home');
  await button(example, 'Watch').click();
  await expect(page.getByTitle('Open this label').first()).toBeVisible();
  await button(example, 'Stop').click();
  await expect(button(example, 'Watch')).toBeVisible();
  await expect.poll(() => server.printer.settings.labelsLeft).toBe(0);
  expect(server.printer.printStatus.waiting).toBe(0);
  expect(server.printer.virtual.zplSettings.media.defaults).toEqual({ PO: 'I' });
});

/** Play an example with other settings than those of the printer. Resolves once it has changed them. */
async function playWithChanges(page, { printer }) {
  await printer.configure({ width: '4', height: '6', zplPaperOut: true });
  await button(article(page, 'Font'), 'Watch').click();
  await expectSettings(printer, ['2', 'false']);
}
const expectSettings = (printer, expected) =>
  expect.poll(() => [printer.settings.height, printer.settings.zplPaperOut].map(String)).toEqual(expected);

for (const [how, leave] of [
  ['closed', (page) => page.close()],
  ['loaded again', (page) => page.reload()],
]) {
  test(`restores the settings when the page is ${how} during an example`, async ({ open, server }) => {
    const page = await open('#examples/font');
    await playWithChanges(page, server);
    await leave(page);
    await expectSettings(server.printer, ['6', 'true']);
  });
}

test('an example stops when the page has lost its connection', async ({ open, server }) => {
  const page = await open('#examples/font', { allowed: /Failed to load|WebSocket|can.t establish|access control/ });
  await playWithChanges(page, server);
  await server.close();
  await expect(button(article(page, 'Font'), 'Watch')).toBeVisible();
  await expect(notice(page, 'not restored')).toHaveCount(0);
  await expectSettings(server.printer, ['6', 'true']);
});

test.describe('with a password', () => {
  test.use({ serverOptions: { password: 'secret' } });

  test('restores the settings after a logout during an example', async ({ open, server }) => {
    const page = await open('#examples/font', { allowed: /401|403/ });
    await page.getByLabel('Password').fill('secret');
    await button(page, 'Log in').click();
    await playWithChanges(page, server);
    await beforeReload(page);
    await button(page, 'Log out').click();
    await expectSettings(server.printer, ['6', 'true']);
    await expect(page.getByLabel('Password')).toBeVisible();
  });
});

test('a reply is explained part by part', async ({ open }) => {
  const page = await open('#examples/host-status');
  const example = article(page, 'Host status');
  await button(example, 'Watch').click();
  await button(example, 'Next step').click();
  await expect(example.locator('[data-pointed]').first()).toBeVisible();
  await commands(page).getByRole('button').nth(1).click(); // stops it
  await expect(example).toHaveCount(0);
});

test('tells when an example cannot go on', async ({ open, server }) => {
  const page = await open('#examples/host-status');
  const fail = async () => {
    throw new Error('Out of order');
  };
  Object.assign(server.printer, { configure: fail, restore: fail });
  await button(article(page, 'Host status'), 'Watch').click();
  await expect(notice(page, 'The example stopped: Out of order')).toBeVisible();
  await expect(notice(page, 'were not restored: Out of order')).toBeVisible();
});
