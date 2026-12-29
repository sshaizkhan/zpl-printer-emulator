// The virtual printer, its labels, and the panels beside it
const net = require('node:net');
const { PNG } = require('../core/node_modules/pngjs');
const { beforeReload, button, copied, expect, file, notice, saved, startServer, test, view } = require('./app');

const label = (text) => `^XA^FO50,50^A0N,60^FD${text}^FS^XZ`;

/** Print as an application does. */
const printTo = ({ port }, zpl) =>
  new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.end(zpl));
    socket.on('error', reject).on('close', resolve).resume();
  });

const stripOf = (page) => page.getByTitle('Open this label');
const listOf = (page) => page.getByRole('region', { name: 'Printed labels' });
const thumbnails = (page) =>
  listOf(page)
    .getByRole('button')
    .filter({ has: page.locator('img') });
const panel = (page, name) => page.getByRole('form', { name });
const openPanel = async (page, name) => {
  await button(page, name).click();
  return panel(page, name);
};
const display = (page) => page.locator('.printer-display');

test('shows what applications print, and tears it off', async ({ page, server }) => {
  await expect(page.getByRole('heading', { name: 'Waiting for a label' })).toBeVisible();
  await expect(button(page, 'Tear off')).toBeDisabled();
  await button(page, 'Copy the command').click();
  expect(await copied(page)).toEqual([`nc -w 1 127.0.0.1 ${server.port} < label.zpl`]);

  await printTo(server, label('One') + label('Two') + label('Three'));
  await expect(stripOf(page)).toHaveCount(3);
  await expect(display(page)).toContainText('Printing');
  await expect(display(page)).toContainText('Ready');
  await button(page, 'Tear off 3 labels').click();
  await expect(page.locator('.strip-torn')).toHaveCount(1); // falls
  await expect(page.locator('.strip-torn')).toHaveCount(0);
  await expect(stripOf(page)).toHaveCount(0);
  await expect(thumbnails(page)).toHaveCount(3);

  await page.reload(); // torn off labels stay so
  await expect(thumbnails(page)).toHaveCount(3);
  await expect(stripOf(page)).toHaveCount(0);
});

test('tears off only what has come out, also of copies with the same time', async ({ page, server }) => {
  await expect(page.getByRole('heading', { name: 'Waiting for a label' })).toBeVisible(); // or all are out before
  await printTo(server, '^XA^FO20,20^A0N,50^FDx^FS^PQ8^XZ');
  // Looks and clicks in one step, because the next copy comes out at any time
  const clicked = await page.waitForFunction(() => {
    const tear = [...document.querySelectorAll('button')].find((b) => /^Tear off [2-7] labels/.test(b.innerText));
    const text = tear?.innerText;
    tear?.click();
    return text && Number(/\d+/.exec(text));
  });
  const count = await clicked.jsonValue();
  await expect(thumbnails(page)).toHaveCount(8);
  await expect(display(page)).toContainText('Ready');
  await expect(stripOf(page)).toHaveCount(8 - count);
});

test('remembers what was torn off in two browser tabs', async ({ open, server }) => {
  const second = await server.printers.add('Second');
  const pages = [await open(), await open()];
  await server.printer.print(label('One'));
  await second.print(label('Two'));
  await pages[1].getByRole('navigation', { name: 'Printers' }).getByRole('button', { name: 'Second' }).first().click();
  for (const page of pages) {
    await button(page, 'Tear off').click();
    await expect(stripOf(page)).toHaveCount(0);
  }
  for (const page of pages) {
    await page.reload();
    await expect(thumbnails(page)).toHaveCount(1);
    await expect(stripOf(page)).toHaveCount(0);
  }
});

test('does not move the paper for people who do not want that', async ({ page, server }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await printTo(server, label('One'));
  await expect(button(page, 'Tear off')).toBeEnabled();
  await button(page, 'Tear off').click();
  await expect(stripOf(page)).toHaveCount(0);
  await expect(page.locator('.strip-torn')).toHaveCount(0);
});

test('looks at one label, downloads, edits and deletes it', async ({ page, server }) => {
  await printTo(server, label('One') + label('Two'));
  await expect(thumbnails(page)).toHaveCount(2);
  await thumbnails(page).nth(1).click(); // the older one
  await expect(page.getByTitle('Back to the printer')).toBeVisible();
  await button(page, 'Edit ZPL').click();
  await expect(panel(page, 'Send ZPL').getByLabel('ZPL', { exact: true })).toHaveValue(label('One'));

  const { name, content } = await saved(page, () => page.getByTitle('Download').click());
  expect(name).toMatch(/^label-.*\.png$/);
  expect(PNG.sync.read(content).width).toBe(812);

  await button(page, 'Actual size').click();
  await expect(page.locator('.stage img')).toHaveJSProperty('width', 812);
  await button(page, 'Actual size').click();
  await button(page, 'Delete').click();
  await expect(thumbnails(page)).toHaveCount(1);
  await expect(stripOf(page)).toHaveCount(1); // back at the printer

  await stripOf(page).click();
  await page.getByTitle('Back to the printer').click();
  await expect(display(page)).toBeVisible();
  await button(page, 'Actual size').click(); // of the newest label
  await expect(page.locator('.stage img')).toHaveJSProperty('width', 812);
  await page.getByTitle('Open in the designer').click();
  await expect(page.getByRole('textbox', { name: 'ZPL of the label' })).toContainText(label('Two'));
});

test('the paper is out at once when the page was hidden', async ({ page, server }) => {
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => true });
  });
  await printTo(server, label('One') + label('Two'));
  await expect(stripOf(page)).toHaveCount(2);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.strip').first()).not.toHaveAttribute('style', /translateY/);
  await expect(display(page)).toContainText('Ready');
});

test('a deleted label leaves no gap in the strip', async ({ page, server }) => {
  await printTo(server, label('One') + label('Two') + label('Three'));
  await expect(button(page, 'Tear off 3 labels')).toBeEnabled();
  await server.printer.removeLabel(server.printer.labels[1].id);
  await expect(stripOf(page)).toHaveCount(2);
  await expect(async () => {
    const [first, second] = await Promise.all([0, 1].map((i) => stripOf(page).nth(i).boundingBox()));
    expect(Math.abs(second.y - first.y - first.height)).toBeLessThan(1);
  }).toPass();
});

test('shows all labels, and asks before it deletes them', async ({ page, server }) => {
  await printTo(server, label('One') + label('Two'));
  await button(page, 'Show all labels').click();
  await expect(display(page)).toHaveCount(0);
  await thumbnails(page).nth(1).click();
  await expect(page.getByTitle('Back to the printer')).toBeVisible();

  const dialog = page.getByRole('dialog', { name: 'Delete labels' });
  await button(page, 'Delete all labels').click();
  await expect(dialog).toContainText('Delete all 2 labels of this printer?');
  await button(dialog, 'Cancel').click();
  await expect(thumbnails(page)).toHaveCount(2);
  await button(page, 'Delete all labels').click();
  await button(dialog, 'Delete labels').click();
  await expect(listOf(page)).toHaveCount(0);
  expect(server.printer.labels).toEqual([]);
});

test('turns the printer off and on, and prints a sample', async ({ page, server }) => {
  const power = page.getByRole('switch', { name: 'Accept connections' });
  await expect(power).toBeChecked();
  await power.click();
  await expect(page.getByRole('heading', { name: 'This printer is off' })).toBeVisible();
  await expect(display(page)).toContainText('Offline');
  await expect(printTo(server, label('One'))).rejects.toThrow('ECONNREFUSED');
  await button(page, 'Print a sample').click();
  await expect(stripOf(page)).toHaveCount(1);
  await button(page, 'Tear off').click();
  await button(page, 'Turn on').click();
  await expect(power).toBeChecked();
  await printTo(server, label('One'));
  await expect(stripOf(page)).toHaveCount(1);
});

test('tells when the port is already in use', async ({ open, server }) => {
  const page = await open('', { allowed: /status of 409/ });
  const other = net.createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => other.on('listening', resolve));
  const settings = await openPanel(page, 'Settings');
  await settings.getByLabel('Port').fill(String(other.address().port));
  await button(settings, 'Save changes').click();
  await expect(notice(page, /Settings not saved: .*already in use/)).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Accept connections' })).toBeChecked(); // at the old port
  await printTo(server, label('One'));
  await expect(stripOf(page)).toHaveCount(1);
  await button(notice(page, /Settings not saved: .*already in use/).locator('..'), 'Dismiss').click();
  await expect(notice(page, /Settings not saved: .*already in use/)).toHaveCount(0);
  other.close();
});

test('adds, selects and removes printers', async ({ page, server }) => {
  const list = page.getByRole('navigation', { name: 'Printers' });
  await expect(list.getByTitle(/^Remove/)).toHaveCount(0); // not the only one
  await button(page, 'Add printer').click();
  await expect(page.getByRole('heading', { name: 'Printer 2' })).toBeVisible();
  await printTo(server, label('One'));
  await expect(listOf(page)).toHaveCount(0); // it is on the other printer
  await list.getByRole('button', { name: /Printer 1 \d+/ }).click();
  await expect(thumbnails(page)).toHaveCount(1);

  await list.getByRole('button', { name: /Printer 2 \d+/ }).hover();
  await button(page, 'Remove Printer 2').click();
  await button(page, 'Cancel').click();
  await button(page, 'Remove Printer 2').click();
  await button(page.getByRole('dialog'), 'Remove printer').click();
  await expect(list.getByText('Printer 2')).toHaveCount(0);
  expect(server.printers.list).toHaveLength(1);
});

test('sends ZPL, and shows the reply', async ({ page }) => {
  const form = await openPanel(page, 'Send ZPL');
  const zpl = form.getByLabel('ZPL', { exact: true });
  await expect(button(form, 'Send')).toBeDisabled();
  await button(form, 'Hello World').click();
  await expect(form.getByText('No mistakes found')).toBeVisible();
  await zpl.press('ControlOrMeta+Enter');
  await expect(stripOf(page)).toHaveCount(1);

  await form.locator('input[type=file]').setInputFiles(file('status.zpl', '~HS'));
  await button(form, 'Send').click();
  await expect(form.locator('.reply')).toContainText('<STX>030,0,0,1218');

  await zpl.fill(`${label('One')}\n^XA^QQ^XZ`);
  const problem = form.getByRole('region', { name: 'Problems' }).getByRole('button');
  await expect(problem).toContainText('line 2');
  await problem.click();
  const selected = await zpl.evaluate(({ value, selectionStart, selectionEnd }) =>
    value.slice(selectionStart, selectionEnd)
  );
  expect(selected).toContain('^QQ');

  // As copied from source code
  await zpl.fill('');
  await zpl.evaluate((editor) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    // Firefox only gives the data of a real paste to the page
    event.clipboardData = { getData: () => '^XA\\r\\n^FO9,9^FDC:\\new^FS\\n^XZ\\n' };
    editor.dispatchEvent(event);
  });
  await expect(zpl).toHaveValue('^XA\n^FO9,9^FDC:\\new^FS\n^XZ\n');

  await view(page, 'Designer').click();
  await button(form, 'Shipping label').click();
  await button(form, 'Send').click();
  await expect(notice(page, 'Sent to the printer')).toBeVisible(); // the labels are not in view
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
});

test('tells when the server cannot be reached', async ({ open }) => {
  const page = await open('', { allowed: /Failed to load|NetworkError|access control|Cross-Origin/ });
  await page.route('**/print', (route) => route.abort());
  await button(page, 'Print a sample').click();
  await expect(notice(page, 'Not printed: Could not reach the server')).toBeVisible();
  await page.route('**/print', (route) => route.fulfill({ status: 502, body: 'Bad gateway' }));
  await button(page, 'Print a sample').click();
  await expect(notice(page, 'Not printed: Server error (502)')).toBeVisible();
  await page.route('**/config', (route) => route.abort());
  const faults = await openPanel(page, 'Faults');
  await faults.getByLabel('Paper out').click();
  await expect(notice(page, 'Fault not changed')).toBeVisible();
  await expect(faults.getByLabel('Paper out')).not.toBeChecked();
});

test('shows when the server is gone, and goes on when it is back', async ({ open, server }) => {
  const page = await open('', { allowed: /Failed to load|WebSocket|can.t establish|NetworkError|access control/ });
  const diagnostics = await openPanel(page, 'Diagnostics');
  const events = diagnostics.getByRole('list', { name: 'Events' }).getByRole('listitem');
  const power = page.getByRole('switch');
  await expect(display(page)).toContainText('Ready');
  for (let i = 0; i < 5; i++) await server.printer.print('~HS');
  await expect(events.filter({ hasText: '~HS' })).toHaveCount(5);
  await events.first().getByTitle('Only this job').click();

  await server.close();
  await expect(notice(page, 'No connection to the server')).toBeVisible();
  await expect(display(page)).toContainText('No connection');
  await expect(power).not.toBeChecked();
  await expect(power).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'This printer is off' })).toHaveCount(0);
  await view(page, 'Designer').click();
  await expect(notice(page, 'No connection to the server')).toBeVisible();
  await view(page, 'Labels').click();

  const next = await startServer({ webPort: new URL(server.url).port });
  try {
    await expect(notice(page, 'Connected to the server again')).toBeVisible();
    await expect(notice(page, 'No connection to the server')).toHaveCount(0);
    await expect(power).toBeChecked();
    await expect(display(page)).toContainText('Ready');
    // Its events, jobs and connections have the same numbers as the ones before
    await next.printer.print('~HI');
    await expect(events.filter({ hasText: '~HI' })).toHaveCount(1);
    await expect(events.filter({ hasText: '~HS' })).toHaveCount(0);
  } finally {
    await next.close();
  }
});

test('changes the settings', async ({ page, server }) => {
  const form = await openPanel(page, 'Settings');
  await form.getByLabel('Name').fill('Warehouse');
  await form.getByLabel('Model').fill('ZT411');
  await form.getByLabel('Width').fill('100');
  await form.getByLabel('Height').fill('50');
  await button(form, 'Save changes').click(); // still in inches
  expect(await form.getByLabel('Width').evaluate((input) => [input.max, input.validity.rangeOverflow])).toEqual([
    '15',
    true,
  ]);
  await expect(form).toBeVisible();
  await form.getByRole('combobox', { name: 'Unit' }).selectOption('millimeters (mm)');
  await form.getByRole('combobox', { name: 'Print density' }).selectOption('12 dpmm (300 dpi)');
  await expect(form.getByLabel('Folder')).toHaveCount(0);
  await form.getByLabel('Save labels to disk').check();
  await expect(form.getByLabel('Folder')).toHaveValue(/labels$/);
  await form.getByRole('combobox', { name: 'File type' }).selectOption('RAW');
  await button(form, 'Save changes').click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Warehouse' })).toBeVisible();
  await expect(display(page)).toContainText('100 x 50 mm');
  const { name, model, density, unit, filetype } = server.printer.settings;
  expect([name, model, density, unit, filetype]).toEqual(['Warehouse', 'ZT411', '12', '3', '3']);

  await openPanel(page, 'Settings');
  await form.getByLabel('Use the size in the ZPL').check();
  await button(form, 'Save changes').click();
  await expect(display(page)).toContainText('Size from the ZPL, or 100 x 50 mm');
  await openPanel(page, 'Settings');
  await form.getByLabel('Name').fill('Not saved');
  await button(form, 'Cancel').click();
  await expect(page.getByRole('heading', { name: 'Warehouse' })).toBeVisible();
});

test('chooses the folder with a dialog in the desktop app', async ({ open, context }) => {
  await context.addInitScript(() => {
    const answers = [undefined, '/home/me/labels']; // the first time, the user cancels
    window.desktop = { chooseFolder: async () => answers.shift() };
  });
  const form = await openPanel(await open(), 'Settings');
  await form.getByLabel('Save labels to disk').check();
  const before = await form.getByLabel('Folder', { exact: true }).inputValue();
  await form.getByRole('button', { name: /^Choose/ }).click();
  await expect(form.getByLabel('Folder', { exact: true })).toHaveValue(before);
  await form.getByRole('button', { name: /^Choose/ }).click();
  await expect(form.getByLabel('Folder', { exact: true })).toHaveValue('/home/me/labels');
});

test('simulates faults, and prints what waited once they are gone', async ({ page, server }) => {
  const faults = await openPanel(page, 'Faults');
  await expect(faults.locator('.reply')).toContainText('ERRORS:         0 00000000 00000000');
  await faults.getByLabel('Media Out').check();
  await faults.locator('section', { hasText: '~HQES' }).getByLabel('Head Open').check();
  await expect(faults.locator('.reply')).toContainText('ERRORS:         1 00000000 00000005');
  await expect(page.getByRole('button', { name: 'Faults 2' })).toBeVisible();
  await printTo(server, label('One'));
  await expect(display(page)).toContainText('1 label waiting');
  await expect(page.getByTitle(/^Not printing/)).toHaveCount(1);
  await button(page, 'Clear and print').click();
  await expect(stripOf(page)).toHaveCount(1);
  await expect(faults.getByLabel('Paper out')).not.toBeChecked();

  // Numbers apply when the user is done
  await faults.getByLabel('Delay (ms)').fill('250');
  expect(server.printer.settings.tcpDelay).toBeFalsy();
  await faults.getByLabel('Delay (ms)').press('Enter');
  await expect.poll(() => Number(server.printer.settings.tcpDelay)).toBe(250);
  await faults.getByLabel('Drop after (bytes)').fill('9');
  await faults.getByLabel('Drop after (bytes)').blur();
  await expect.poll(() => Number(server.printer.settings.tcpDropAfter)).toBe(9);
  await faults.getByLabel('Print, but never answer').check();
  await faults.getByLabel('Do not answer, like printers').check();
  await expect.poll(() => String(server.printer.settings.disableHqes)).toBe('true');
  await expect(page.getByRole('button', { name: 'Faults 3' })).toBeVisible();
  await button(faults, 'Close').click();
  await expect(faults).toHaveCount(0);
});

test('the roll beside the printer turns with each label, and gets thinner until it is empty', async ({
  page,
  server,
}) => {
  const roll = page.locator('.printer').locator('..').getByRole('img');
  const rotor = page.getByTestId('rotor');
  const angle = async () => Number(/[\d.]+/.exec((await rotor.getAttribute('transform')) ?? '0'));
  const paper = page.locator('rect.roll-paper');
  const height = async () => (await paper.boundingBox()).height;
  await expect(roll).toHaveAccessibleName('Infinite roll');
  const full = await height();
  expect(await angle()).toBe(0);
  await server.printer.print(label('One'));
  await expect(button(page, 'Tear off')).toBeEnabled();
  const first = await angle();
  expect(first).toBeGreaterThan(0);
  expect(await height()).toBeCloseTo(full, 0); // an infinite one stays as it is

  server.printer.refill(4, 2);
  await expect(roll).toHaveAccessibleName('2 of 4 labels left');
  await expect.poll(height).toBeLessThan(full * 0.35); // two labels are hardly thicker than the core
  await server.printer.print(label('Two'));
  await expect(roll).toHaveAccessibleName('1 of 4 labels left');
  await expect.poll(angle).not.toBe(first);
  await server.printer.print(label('Three').repeat(2));
  await expect(roll).toHaveAccessibleName('The roll is empty');
  await expect(paper).toHaveCount(0);
  await button(page, 'New roll').click();
  await expect(roll).toHaveAccessibleName('3 of 4 labels left');
});

test('a roll is as thick as the labels on it, also when it is full', async ({ page, server }) => {
  const paper = page.locator('rect.roll-paper');
  const height = async () => (await paper.boundingBox()).height;
  const full = await height(); // an infinite one
  const share = (labels) => Math.sqrt(20 ** 2 + (labels * 152.4 * 0.15) / Math.PI) / 63.5;
  for (const labels of [500, 250, 20]) {
    server.printer.refill(labels);
    await expect.poll(async () => Math.abs((await height()) / full - share(labels))).toBeLessThan(0.01);
  }
  await server.printer.configure({ height: '3' }); // half as long
  server.printer.refill(500);
  await expect.poll(async () => Math.abs((await height()) / full - share(250))).toBeLessThan(0.01);
});

test('a printer that is added has a roll of 500 labels, and the settings make it infinite', async ({
  page,
  server,
}) => {
  await button(page, 'Add printer').click();
  await expect(display(page)).toContainText('500 labels left');
  const { settings } = server.printers.list[1];
  const form = await openPanel(page, 'Settings');
  const infinite = form.getByLabel('Infinite roll');
  const size = form.getByLabel('Labels on a full roll');
  const save = async () => {
    await button(form, 'Save changes').click();
    await expect(form).toHaveCount(0);
  };
  await expect(infinite).not.toBeChecked();
  await expect(size).toHaveValue('500');
  await infinite.check();
  await expect(size).toHaveCount(0);
  await save();
  await expect(display(page)).not.toContainText(' left');
  expect([settings.rollSize, settings.labelsLeft]).toEqual([null, null]);

  await openPanel(page, 'Settings');
  await expect(infinite).toBeChecked();
  await infinite.uncheck();
  await size.fill('20');
  await save();
  await expect(display(page)).toContainText('20 labels left');

  await expect(page.locator('.roll')).toBeVisible();

  // Other settings do not add paper
  server.printers.list[1].refill(20, 7);
  await openPanel(page, 'Settings');
  await form.getByLabel('Model').fill('MINE');
  await infinite.check();
  await infinite.uncheck();
  await save();
  expect([settings.model, settings.rollSize, settings.labelsLeft]).toEqual(['MINE', 20, 7]);
});

test('prints until the roll is empty, and waits for each label that peels off', async ({ page, server }) => {
  const faults = await openPanel(page, 'Faults');
  const roll = faults.getByLabel('Labels left on the roll');
  await expect(roll).toHaveValue('');
  await roll.fill('2');
  await roll.press('Enter');
  await expect(display(page)).toContainText('2 labels left');
  await printTo(server, label('One').repeat(3));
  await expect(display(page)).toContainText('Not printing: paper out');
  await expect(display(page)).toContainText('1 label waiting');
  await expect(roll).toHaveValue('0');
  await expect(faults.locator('.reply')).toContainText('ERRORS:         1 00000000 00000001');
  await button(page, 'New roll').click();
  await expect(stripOf(page)).toHaveCount(3);
  await expect(display(page)).toContainText('1 label left');
  await roll.fill('');
  await roll.press('Enter');
  await expect(display(page)).not.toContainText(' left');

  await faults.getByLabel('Wait until each label is taken').check();
  await expect.poll(() => String(server.printer.settings.labelSensor)).toBe('true');
  await printTo(server, `^XA^MMP^XZ${label('Two').repeat(2)}`);
  await expect(display(page)).toContainText('Not printing: label not taken');
  await button(page, 'Take the label').click();
  await expect(stripOf(page)).toHaveCount(5);
  await button(page, 'Take the label').click();
  await expect(display(page)).toContainText('Ready');
  await printTo(server, `^XA^MMA^XZ${label('Three')}`);
  await button(page, 'Start signal').click();
  await expect(stripOf(page)).toHaveCount(6);
});

test('chooses a profile, and prints slowly', async ({ page, server }) => {
  const form = await openPanel(page, 'Settings');
  const profile = form.getByRole('combobox', { name: 'Profile' });
  await expect(profile).toHaveValue('generic');
  await profile.selectOption('Generic printer, 300 dpi');
  await expect(form.getByLabel('Model')).toHaveValue('ZPL-EMULATOR-300dpi');
  await expect(form.getByRole('combobox', { name: 'Print density' })).toHaveValue('12');
  await form.getByLabel('Model').fill('MINE');
  await form.getByLabel('Print as slowly as a real printer').check();
  await button(form, 'Save changes').click();
  await expect(form).toHaveCount(0);
  const { profile: id, model, density, simulateSpeed } = server.printer.settings;
  expect([id, model, density, simulateSpeed]).toEqual(['generic-300dpi', 'MINE', '12', true]);
});

test('shows what happens at the printer, and records it for a replay', async ({ open, server }) => {
  const page = await open('', { allowed: /Failed to load/ }); // when a recording is refused
  const diagnostics = await openPanel(page, 'Diagnostics');
  const events = diagnostics.getByRole('list', { name: 'Events' }).getByRole('listitem');
  await printTo(server, '~HS');
  await expect(events.filter({ hasText: 'Sends a reply' })).toHaveCount(1);
  await expect(events.filter({ hasText: 'The client has finished sending' })).toHaveCount(1);
  await server.printer.configure({ zplPaperOut: true });
  await printTo(server, label('One'));
  await expect(events.filter({ hasText: 'Held: Paper Out' }).first()).toContainText('1 label waiting');
  await server.printer.configure({ zplPaperOut: false });
  await expect(events.filter({ hasText: 'Label 1 printed' })).toContainText('Copy 1, waited');
  await expect(diagnostics).not.toContainText('^FDOne');

  await diagnostics.getByRole('combobox', { name: 'Source' }).selectOption('Connection 1');
  await expect(events.filter({ hasText: 'Label 1' })).toHaveCount(0);
  await diagnostics.getByRole('combobox', { name: 'Source' }).selectOption('Connection 2');
  await expect(events.filter({ hasText: 'Label 1 printed' })).toHaveCount(1);
  await diagnostics.getByRole('combobox', { name: 'Source' }).selectOption('Everything');
  await events.filter({ hasText: 'Label 1 printed' }).getByTitle('Only this job').click();
  await expect(events.filter({ hasText: '~HS' })).toHaveCount(0);
  await expect(events.filter({ hasText: 'Label 1 accepted' })).toHaveCount(1);
  await button(diagnostics, 'Only job 2: show all').click();
  await diagnostics.getByRole('textbox', { name: 'Search the events' }).fill('~hs');
  await expect(events).toHaveCount(1);
  await diagnostics.getByRole('textbox', { name: 'Search the events' }).fill('');

  await button(diagnostics, 'Pause the list').click();
  await printTo(server, label('Two'));
  await expect(stripOf(page)).toHaveCount(2);
  await expect(events.filter({ hasText: 'Label 2 printed' })).toHaveCount(0);
  await button(diagnostics, 'Show new events').click();
  await expect(events.filter({ hasText: 'Label 2 printed' })).toHaveCount(1);
  await button(diagnostics, 'Clear the events').click();
  await expect(diagnostics).toContainText('Print something');

  // Without label data, a recording cannot be replayed
  await button(diagnostics, 'Record').click();
  await expect(diagnostics.getByRole('status')).toContainText('cannot be replayed');
  const redacted = await saved(page, () => button(diagnostics, 'Stop and save').click());
  expect(redacted.name).toBe('Printer-1-recording.json');
  const replay = (content) =>
    diagnostics.getByLabel('Replay a recording').setInputFiles(file('recording.json', content));
  await replay(redacted.content);
  await expect(notice(page, 'Not replayed: The recording has no label data')).toBeVisible();

  await diagnostics.getByLabel('Include label data').check();
  await expect.poll(() => server.printer.timeline.keepsData).toBe(true);
  await button(diagnostics, 'Record').click();
  await expect(diagnostics.getByRole('status')).toContainText('It contains all label data');
  await printTo(server, `~HI${label('Three')}`);
  await expect(diagnostics.locator('pre', { hasText: '^FDThree' })).toHaveCount(1);
  await expect(stripOf(page)).toHaveCount(3);
  const { content } = await saved(page, () => button(diagnostics, 'Stop and save').click());
  await replay(content);
  await expect(diagnostics).toContainText('The replay did the same');
  const changed = JSON.parse(content);
  changed.events.find(({ type }) => type === 'reply').data = Buffer.from('Other').toString('base64');
  await replay(JSON.stringify(changed));
  await expect(diagnostics.getByRole('alert')).toContainText('The replay differs at event');
  await replay('Not JSON');
  await expect(notice(page, 'Not replayed: This is not a recording')).toBeVisible();
});

test('the source of the diagnostics stays when its events are cleared', async ({ page, server }) => {
  const diagnostics = await openPanel(page, 'Diagnostics');
  const events = diagnostics.getByRole('list', { name: 'Events' }).getByRole('listitem');
  const source = diagnostics.getByRole('combobox', { name: 'Source' });
  await printTo(server, '~HS');
  await printTo(server, '~HS');
  await source.selectOption('Connection 2');
  await expect(events.filter({ hasText: '#2' }).first()).toBeVisible();
  await button(diagnostics, 'Clear the events').click();
  await expect(events).toHaveCount(0);
  await printTo(server, label('Three'));
  await expect(diagnostics).toContainText('No event matches.');
  await expect(source.getByRole('option', { selected: true })).toHaveText('Connection 2');
  await source.selectOption('Everything');
  await expect(events.filter({ hasText: 'Label 1 printed' })).toContainText('#3');
});

test('a label belongs to its connection, also when the start of its job is gone', async ({ page, server }) => {
  await server.printer.configure({ zplPaperOut: true });
  await printTo(server, label('One'));
  await expect(display(page)).toContainText('1 label waiting');
  const diagnostics = await openPanel(page, 'Diagnostics');
  const events = diagnostics.getByRole('list', { name: 'Events' }).getByRole('listitem');
  const source = diagnostics.getByRole('combobox', { name: 'Source' });
  await expect(events.first()).toBeVisible();
  await button(diagnostics, 'Clear the events').click();
  await expect(events).toHaveCount(0);
  await server.printer.configure({ zplPaperOut: false });
  await expect(events.filter({ hasText: 'Label 1 printed' })).toBeVisible();
  await source.selectOption('Not over TCP');
  await expect(events.filter({ hasText: 'Label 1 printed' })).toHaveCount(0);
  await source.selectOption('Connection 1');
  await expect(events.filter({ hasText: 'Label 1 printed' })).toBeVisible();
});

test('a warning and an error stay when many labels are saved after them', async ({ page, server }) => {
  await expect(page.getByRole('heading', { name: 'Waiting for a label' })).toBeVisible();
  const tell = (text, type) => server.printer.emit('message', 'notification', { text, type });
  tell('A warning', 'warning');
  tell('An error', 'error');
  for (let i = 1; i <= 10; i++) tell(`Label ${i} saved`, 'success');
  await expect(notice(page, 'Label 10 saved')).toBeVisible();
  await expect(notice(page, 'A warning')).toBeVisible();
  await expect(notice(page, 'An error')).toBeVisible();
  await expect(notice(page, /^Label \d+ saved$/)).toHaveCount(3);
});

test('the focus goes into a panel, and back to its button', async ({ page }) => {
  for (const [name, close] of [
    ['Settings', (form) => button(form, 'Cancel').click()],
    ['Faults', () => page.keyboard.press('Escape')],
    ['Send ZPL', (form) => button(form, 'Close').click()],
  ]) {
    const form = await openPanel(page, name);
    await expect(form).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(form).not.toBeFocused();
    await form.getByRole('button').first().focus();
    await close(form);
    await expect(button(page, name)).toBeFocused();
  }
  // From one to the other
  await openPanel(page, 'Settings');
  await expect(await openPanel(page, 'Diagnostics')).toBeFocused();
});

test('another printer does not take the focus away from the list of printers', async ({ page, server }) => {
  await server.printers.add('Second');
  await openPanel(page, 'Settings');
  const second = page.getByRole('button', { name: /^Off Second/ });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Settings').getByLabel('Name')).toHaveValue('Second');
  await expect(second).toBeFocused();
});

test('tells in the diagnostics that a label was not saved', async ({ page, server }) => {
  await server.printer.configure({ saveLabels: true, path: __filename }); // no folder
  await printTo(server, label('One'));
  const events = (await openPanel(page, 'Diagnostics')).getByRole('list', { name: 'Events' }).getByRole('listitem');
  await expect(events.filter({ hasText: 'Label 1 not saved' })).toContainText('EEXIST');
});

test('tells how much a full printer has lost, and what it had not read yet', async ({ page, server }) => {
  const diagnostics = await openPanel(page, 'Diagnostics');
  const drops = diagnostics.getByRole('listitem').filter({ hasText: 'Connection reset' });
  const labels = (count) =>
    Array.from({ length: count }, (_, i) => `^XA^FO10,10^A0N,24^FD${String(i + 1).padStart(3, '0')}^FS^XZ`).join('');
  await server.printer.configure({ maxPendingBytes: 30, zplPrinterPaused: true });
  const send = (zpl) =>
    new Promise((resolve) => {
      const socket = net.connect(server.port, '127.0.0.1', () => socket.write(zpl));
      socket.on('error', () => {}).on('close', resolve);
    });
  await send(labels(2));
  await expect(drops.first()).toContainText('Connection reset, 30 bytes lost');
  await expect(drops.first()).toContainText('because the printer is full');
  await expect(drops.first()).not.toContainText('not read yet');
  await server.printer.print('~JA');
  await button(diagnostics, 'Clear the events').click();
  await send(labels(36));
  await expect(drops).toHaveCount(1);
  await expect(drops).toContainText('Connection reset, at least 26 bytes lost');
  await expect(drops).toContainText('1054 bytes received before were not read yet');
  await server.printer.configure({ tcpDropAfter: 5 });
  await send('~HS~HS');
  await expect(drops.filter({ hasText: 'Connection reset after 5 bytes' })).toContainText('as set in Faults');
});

test('keeps the theme, which first is that of the system', async ({ page }) => {
  const root = page.locator('html');
  await expect(root).not.toHaveClass(/dark/);
  await button(page, 'Toggle dark mode').click();
  await expect(root).toHaveClass(/dark/);
  await page.reload();
  await expect(root).toHaveClass(/dark/);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });

  test('nothing is wider than the page', async ({ page, server }) => {
    await expect(page.locator('html')).toHaveClass(/dark/);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await printTo(server, label('One'));
    await expect(stripOf(page)).toHaveCount(1);
    for (const name of ['Designer', 'Examples', 'Labels']) {
      await view(page, name).click();
      expect(await fits(), name).toBe(true);
    }
    for (const name of ['Settings', 'Faults', 'Send ZPL']) {
      const form = await openPanel(page, name);
      await expect(form).toBeVisible();
      expect(await fits(), name).toBe(true);
      await button(form, 'Close').click();
    }
    await view(page, 'Examples').click();
    await page.getByRole('combobox', { name: 'Example' }).selectOption('host-status');
    await expect(page.getByRole('article', { name: 'Host status' })).toBeVisible();
  });
});

test.describe('with a password', () => {
  test.use({ serverOptions: { password: 'secret' } });

  test('logs in and out', async ({ open }) => {
    const page = await open('', { allowed: /401|403|WebSocket/ });
    await page.getByLabel('Password').fill('wrong');
    await button(page, 'Log in').click();
    await expect(page.getByRole('alert')).toContainText(/password/i);
    await button(page, 'Toggle dark mode').click();
    await page.getByLabel('Password').fill('secret');
    await button(page, 'Log in').click();
    await expect(page.getByRole('heading', { name: 'Waiting for a label' })).toBeVisible();
    await beforeReload(page);
    await button(page, 'Log out').click();
    await expect(page.getByLabel('Password')).toBeVisible();
  });

  test('a tab whose session has ended goes on with a newer one of the browser', async ({ open, context, server }) => {
    const logInAt = async (page) => {
      await page.getByLabel('Password').fill('secret');
      await button(page, 'Log in').click();
      await expect(page.getByRole('heading', { name: 'Waiting for a label' })).toBeVisible();
    };
    const [one, two] = [await open('', { allowed: /40[13]/ }), await open('', { allowed: /40[13]/ })];
    await logInAt(one);
    const [{ name, value }] = await context.cookies();
    await context.clearCookies();
    await logInAt(two);
    const response = await fetch(`${server.url}api/logout`, {
      method: 'POST',
      headers: { Cookie: `${name}=${value}` },
    });
    expect(response.status).toBe(200);
    await expect(notice(one, 'Connected to the server again')).toBeVisible();
    await expect(one.getByText('No connection to the server')).toHaveCount(0);
    await printTo(server, label('One'));
    await expect(stripOf(one)).toHaveCount(1);

    // Logging out ends the session in both tabs
    await button(two, 'Log out').click();
    await expect(one.getByLabel('Password')).toBeVisible();
    await expect(two.getByLabel('Password')).toBeVisible();
  });
});

test('sends a file with a binary image, and one that is not in UTF-8', async ({ page, server }) => {
  const form = await openPanel(page, 'Send ZPL');
  const open = (name, buffer) => form.getByLabel('Open file').setInputFiles({ name, mimeType: '', buffer });
  await open('image.bin', Buffer.from('^XA^FO20,20^GFB,4,4,2,\xff\x00\xaa^^FS^XZ', 'latin1'));
  await expect(form.getByLabel('ZPL', { exact: true })).toHaveValue('^XA^FO20,20^GFA,4,4,2,FF00AA5E^FS^XZ');
  await form.getByRole('button', { name: 'Send' }).click();
  await expect(thumbnails(page)).toHaveCount(1);
  expect(server.printer.renderErrors).toEqual([]);
  await open('windows.zpl', Buffer.from('^XA^FDCaf\xe9^FS^XZ', 'latin1'));
  await expect(form.getByLabel('ZPL', { exact: true })).toHaveValue('^XA^FDCafé^FS^XZ');
  await expect(page.getByText(/windows.zpl is not in UTF-8/)).toBeVisible();
});

test('warns of UTF-8 that is printed as other characters', async ({ page, server }) => {
  await expect(page.getByRole('heading', { name: 'Waiting for a label' })).toBeVisible();
  await server.printer.virtual.receive('^XA^FO20,20^A0N,40^FDCafé^FS^XZ');
  await expect(page.getByText('"é" is printed as "├®". Put ^CI28 before it')).toBeVisible();
  await expect(thumbnails(page)).toHaveCount(1);
});

test('Send ZPL opens a file in UTF-16', async ({ page }) => {
  await button(page, 'Send ZPL').click();
  const zpl = '^XA^FO50,50^A0N,30^FDHello^FS^XZ';
  const buffer = Buffer.from(`\ufeff${zpl}`, 'utf16le');
  await page.getByLabel('Open file').setInputFiles({ name: 'a.zpl', mimeType: '', buffer });
  await expect(page.getByLabel('ZPL', { exact: true })).toHaveValue(zpl);
  await expect(notice(page, 'is in UTF-16')).toBeVisible();
});

test('diagnostics tell a label without a barcode from one that is not printed', async ({ page, server }) => {
  await button(page, 'Diagnostics').click();
  const events = page.getByRole('list', { name: 'Events' });
  await server.printer.virtual.receive('^XA^FO50,50^BEN,100^FDabc^FS^XZ');
  await expect(events.getByText('Not printed', { exact: true })).toHaveCount(1);
  await server.printer.virtual.receive('^XA^FO50,50^A0N,40^FDHello^FS^FO50,200^BEN,100^FDabc^FS^XZ');
  await expect(events.getByText('Printed without a barcode')).toHaveCount(1);
  await expect(events.getByText('Not printed', { exact: true })).toHaveCount(1);
});

test('a printer whose port is taken tells why it is off', async ({ open, server }) => {
  server.printer.virtual.stop();
  server.printer.virtual.emit('server-error', new Error('listen EADDRINUSE: address already in use'));
  const page = await open();
  await expect(page.getByText('It could not be turned on: listen EADDRINUSE')).toBeVisible();
});
