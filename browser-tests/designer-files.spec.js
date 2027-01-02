// Labels, tables, images and fonts that the label designer opens, saves and shares
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('../core/node_modules/pngjs');
const { button, copied, dropFiles, file, notice, saved, view } = require('./app');
const { Designer, expect, label, linkTo, test } = require('./designer');

const VARIABLE = '^FO20,20^A0N,30^FD{{name}}^FS';
const BOX = '^FO100,100^GB80,60,60^FS';
const FONT = Buffer.from(fs.readFileSync(path.join(__dirname, '../core/test/block-font.hex'), 'utf8').trim(), 'hex');

/** A picture that is black at the left and gray at the right. */
function picture() {
  const png = new PNG({ width: 80, height: 40 });
  for (let i = 0; i < 80 * 40; i++) png.data.set(i % 80 < 40 ? [0, 0, 0, 255] : [128, 128, 128, 255], i * 4);
  return PNG.sync.write(png);
}
const dotsIn = (zpl) => /\^GFA,\d+,\d+,\d+,([^^]*)/.exec(zpl)[1];

test('starts with a shipping label, and offers others', async ({ page }) => {
  await view(page, 'Designer').click();
  const designer = new Designer(page);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Shipping label');
  await expect(designer.elements).toHaveCount(13);
  await expect(page.getByLabel('0 problems')).toBeVisible();

  for (const [name, count, title] of [
    ['Price label', 5, 'Price label'],
    ['Asset tag', 5, 'Asset tag'],
    ['Empty label', 0, ''],
  ]) {
    await button(page, 'New').click();
    const dialog = page.getByRole('dialog', { name: 'New label' });
    await expect(dialog.locator('img')).toHaveCount(3); // previews
    await button(dialog, name).click();
    await expect(designer.elements).toHaveCount(count);
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(title);
  }
  await expect(designer.tabs).toHaveCount(0); // nothing was changed, so the same tab was used
});

test('opens and saves a ZPL file', async ({ design }) => {
  const designer = await design(BOX);
  const { page } = designer;
  await button(page, 'New').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Open a ZPL file').click()]);
  await chooser.setFiles(file('My box.v2.zpl', '^XA\r\n^FO1,1^GB9,9,9^FS\r\n^XZ'));
  await expect(designer.tabs).toHaveText(['Test', 'My box.v2']);
  await expect(designer.tabs.nth(1).getByTitle('Not saved in a file')).toHaveCount(0);

  await page.getByLabel('Name', { exact: true }).fill('Box / 1');
  await designer.type('^XA^XZ');
  await expect(designer.tabs.nth(1).getByTitle('Not saved in a file')).toHaveCount(1);
  const { name, content } = await saved(page, () => button(page, 'Save').click());
  expect(name).toBe('Box-1.zpl');
  expect(content.toString()).toBe('^XA\n^FO1,1^GB9,9,9^FS\n^XZ^XA^XZ');
  await expect(designer.tabs.nth(1).getByTitle('Not saved in a file')).toHaveCount(0);

  await page.getByLabel('ZPL file').setInputFiles(file('no.txt', 'nothing'));
  await expect(notice(page, 'There is no label in no.txt')).toBeVisible();
});

test('opens files that are dropped on it', async ({ design }) => {
  const designer = await design(VARIABLE);
  const { page } = designer;
  const area = page.locator('.designer');
  await dropFiles(area, [{ name: 'names.csv', bytes: [...Buffer.from('name\nJos'), 0xe9] }]); // as Excel saves it
  await expect(page.getByRole('dialog', { name: 'names.csv' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(designer.elements).toHaveText(['{{name}}']);
  await expect(designer.variables.getByLabel('name')).toHaveValue('José');

  await dropFiles(area, [
    { name: 'one.zpl', text: '^XA^FO1,1^FDone^FS^XZ' },
    { name: 'two.zpl', text: '^XA^FO1,1^FDtwo^FS^XZ' },
  ]);
  await expect(designer.tabs).toHaveText(['Test', 'one', 'two']);
  await dropFiles(area, [{ name: 'names.csv', text: 'name\nA' }]);
  await expect(notice(page, 'This label has no variables')).toBeVisible();
  await dropFiles(area, [{ name: 'photo.png', type: 'image/png', bytes: [...picture()] }]);
  await expect(page.getByRole('dialog', { name: 'Add an image' })).toBeVisible();
});

test('turns a picture into dots', async ({ design }) => {
  const designer = await design('');
  const { page } = designer;
  const dialog = page.getByRole('dialog', { name: 'Add an image' });
  const add = async (change = () => {}) => {
    await page.getByLabel('Image file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: picture() });
    await expect(button(dialog, 'Add to the label')).toBeEnabled();
    await change();
    await button(dialog, 'Add to the label').click();
    await expect(dialog).toHaveCount(0);
    const zpl = await designer.zpl();
    await button(page, 'Undo (Ctrl + Z)').click();
    return dotsIn(zpl);
  };

  const photo = await add();
  const logo = await add(() => button(dialog, 'Logo or drawing').click());
  const bright = await add(async () => {
    await button(dialog, 'Logo or drawing').click();
    await dialog.getByLabel('Brightness').fill('60');
  });
  const swapped = await add(async () => {
    await button(dialog, 'Logo or drawing').click();
    await dialog.getByLabel('Brightness').fill('-60');
    await dialog.getByLabel('Swap black and white').check();
  });
  expect(new Set([photo, logo, bright, swapped]).size).toBe(4);
  expect(bright).toMatch(/^PF,/); // only the left half is black
  expect(swapped).toMatch(/^P0!/);

  const small = await add(() => dialog.getByLabel('Width').fill('5'));
  expect(small.length).toBeLessThan(photo.length);
});

test('tells when a picture or font cannot be read', async ({ design }) => {
  const { page } = await design('');
  await page.getByLabel('Image file').setInputFiles(file('broken.png', 'no picture', 'image/png'));
  await expect(notice(page, 'broken.png is not a picture that this browser can read')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await button(page, 'More').click();
  await button(page, 'Own font').click();
  await page.getByLabel('Font file').setInputFiles(file('broken.ttf', 'no font'));
  await expect(notice(page, 'broken.ttf is not a TTF or OTF font')).toBeVisible();
  await page.getByLabel('Font file').setInputFiles({ ...file('large.ttf', ''), buffer: Buffer.alloc(4_000_001) });
  await expect(notice(page, 'large.ttf is larger than 4 MB')).toBeVisible();
});

test('stores a font on the printer, and uses it', async ({ design, server }) => {
  const designer = await design('');
  const { page } = designer;
  const dialog = page.getByRole('dialog', { name: 'Text in your own font' });
  await button(page, 'More').click();
  await button(page, 'Own font').click();
  await page.getByLabel('Font file').setInputFiles({ name: 'Block-Regular.ttf', mimeType: '', buffer: FONT });
  await expect(dialog.getByLabel('Name on the printer')).toHaveValue('BLOCKREG');
  await dialog.getByLabel('Name on the printer').fill('block');
  const { name, content } = await saved(page, () => button(dialog, 'Save for a printer').click());
  expect(name).toBe('BLOCK.zpl');
  expect(content.toString()).toBe(`~DYE:BLOCK,A,T,${FONT.length},,${FONT.toString('hex').toUpperCase()}`);
  await button(dialog, 'Store and add').click();
  await designer.expectZpl('^A@N,40,,E:BLOCK.TTF^FDText^FS');
  await designer.property('Text').fill('A'); // all that this font has
  await designer.drawn(1);
  expect(server.printer.files).toEqual([{ name: 'E:BLOCK.TTF', size: FONT.length }]);

  // The next time, it is in the list
  await button(page, 'Own font').click();
  await button(dialog, 'E:BLOCK.TTF').click();
  await expect(designer.elements).toHaveCount(2);
  await designer.choice('Font').selectOption('0');
  await designer.expectZpl(/\^A0N,40.*Text/);
  await designer.choice('Font').selectOption('E:BLOCK.TTF');
  await expect.poll(() => designer.zpl()).not.toContain('^A0N');
});

test('a font does not replace another one without telling', async ({ design, server }) => {
  const { page } = await design('');
  const dialog = page.getByRole('dialog', { name: 'Text in your own font' });
  const name = dialog.getByLabel('Name on the printer');
  const choose = async (fileName) => {
    await button(page, 'Own font').click();
    await page.getByLabel('Font file').setInputFiles({ name: fileName, mimeType: '', buffer: FONT });
  };
  await button(page, 'More').click();
  await choose('NotoSans-Bold.ttf');
  await expect(name).toHaveValue('NOTOSANS');
  await button(dialog, 'Store and add').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => server.printer.files.length).toBe(1);
  await choose('NotoSans-Regular.ttf');
  await expect(name).toHaveValue('NOTOSAN2');
  await name.fill('NOTOSANS');
  await expect(dialog.getByRole('status')).toContainText('E:NOTOSANS.TTF is stored already');
  await expect(button(dialog, 'Replace and add')).toBeVisible();
});

test('fills in, checks and prints the rows of a table', async ({ design, server }) => {
  const designer = await design(`${VARIABLE}\n^FO20,90^A0N,30^FD{{city}} {{fixed}}^FS`);
  const { page, variables } = designer;
  await variables.getByLabel('fixed').fill('typed');
  const long = 'A name that does not fit on this label at all';
  await page
    .getByLabel('Table file')
    .setInputFiles(file('people.csv', `Name;Town;Other\nAnn;Bath;x\n"${long}";York;x\nCy;;x`));
  const dialog = page.getByRole('dialog', { name: 'people.csv' });
  await expect(dialog.getByRole('combobox', { name: 'name' })).toHaveValue('0');
  await dialog.getByRole('combobox', { name: 'city' }).selectOption('Town');
  await button(dialog, 'Check all rows').click();
  await expect(dialog.getByText('1 of 3 rows have problems')).toBeVisible();
  await dialog.getByRole('button', { name: 'Row 2' }).click();
  await expect(variables.getByText('Row 2 of 3')).toBeVisible();
  await expect(variables.getByLabel('name')).toHaveValue(long);
  await expect(variables.getByLabel('name')).toHaveJSProperty('readOnly', true);

  await button(variables, 'Row after').click();
  await expect(button(variables, 'Row after')).toBeDisabled();
  await expect(variables.getByLabel('name')).toHaveValue('Cy');
  await button(variables, 'Row before').click();
  await button(variables, 'Check and print all').click();
  await dialog.getByRole('combobox', { name: 'name' }).selectOption('Other');
  await button(dialog, 'Check all rows').click();
  await expect(dialog.getByText('All 3 rows are fine')).toBeVisible();
  await dialog.getByRole('combobox', { name: 'name' }).selectOption('None, use the value that was typed');
  await dialog.getByRole('combobox', { name: 'name' }).selectOption('Name');
  await button(dialog, 'Print 3 labels').click();
  await expect(notice(page, 'Sent 3 labels to Printer 1')).toBeVisible();
  await expect.poll(() => server.printer.labels.length).toBe(3);
  const texts = server.printer.labels.map(({ fields }) => fields.map(({ data }) => data)).reverse();
  expect(texts).toEqual([
    ['Ann', 'Bath typed'],
    [long, 'York typed'],
    ['Cy', ' typed'],
  ]);

  await button(variables, 'Remove the table').click();
  await expect(variables.getByLabel('name')).toHaveValue('');
  await page.getByLabel('Table file').setInputFiles(file('empty.csv', 'name'));
  await expect(notice(page, 'empty.csv needs the names of the columns')).toBeVisible();
});

test('checks and prints of a table stop when the server is gone', async ({ design }) => {
  const { page } = await design(VARIABLE, 'Test', { allowed: /500/ });
  await page.getByLabel('Table file').setInputFiles(file('a.csv', 'name\nA'));
  for (const path of ['check', 'print']) {
    await page.route(`**/${path}`, (route) => route.fulfill({ status: 500, json: { error: 'Out of order' } }));
  }
  await button(page, 'Check all rows').click();
  await expect(notice(page, 'Not checked: Out of order')).toBeVisible();
  await button(page, 'Print 1 label').click();
  await expect(notice(page, 'Not all printed: Out of order')).toBeVisible();
});

test('writes variables in another way', async ({ design }) => {
  const designer = await design(VARIABLE);
  const { page, variables } = designer;
  await variables.getByLabel('name').fill('Ann');
  const dialog = page.getByRole('dialog', { name: 'How variables are written' });
  await button(variables, 'How variables are written').click();
  await dialog.getByLabel('Before the name').fill('a');
  await expect(button(dialog, 'Use these')).toBeDisabled();
  await dialog.getByLabel('Before the name').fill('${');
  await dialog.getByLabel('After the name').fill('}');
  await expect(dialog.getByText('A variable then looks like ${name}.')).toBeVisible();
  await button(dialog, 'Use these').click();
  await designer.expectZpl('^FD${name}^FS');
  await expect(variables.getByLabel('name')).toHaveValue('Ann');
  await expect(designer.editor.locator('.zpl-variable')).toHaveText('${name}');

  await button(variables, 'How variables are written').click();
  await dialog.getByLabel('Before the name').fill('[[');
  await dialog.getByLabel('After the name').fill(']]');
  await dialog.getByLabel('Also rewrite the variable').uncheck();
  await button(dialog, 'Use these').click();
  await designer.expectZpl('^FD${name}^FS');
  await expect(variables.getByLabel('name')).toHaveCount(0);
});

test('prints the label with its values', async ({ design, server }) => {
  const designer = await design(VARIABLE);
  await designer.variables.getByLabel('name').fill('Ann');
  await button(designer.page, 'Print').click();
  await expect(notice(designer.page, 'Sent to Printer 1')).toBeVisible();
  await expect.poll(() => server.printer.labels[0]?.fields[0].data).toBe('Ann');
  await designer.type('~HI');
  await button(designer.page, 'Print').click();
  await expect(notice(designer.page, 'Sent to Printer 1, which replied')).toBeVisible();
});

test('shares a link that contains the label', async ({ design, open }) => {
  const designer = await design(VARIABLE, 'Größe');
  const { page } = designer;
  await designer.variables.getByLabel('name').fill('Ann');
  await button(page, 'Share').click();
  await page.keyboard.press('ArrowUp'); // the last one
  await page.keyboard.press('ArrowDown'); // the first one
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Link to this label' });
  const link = dialog.getByRole('textbox', { name: 'Link' });
  await expect(link).toHaveValue(/^https:\/\/sshaizkhan\.github\.io\/zpl-printer-emulator\/#zplz=/);
  await dialog.getByRole('combobox', { name: 'Opens in' }).selectOption({ index: 1 });
  await expect(link).toHaveValue(/^http:\/\/127/);
  await button(dialog, 'Copy the link').click();
  await expect(notice(page, 'Copied')).toBeVisible();
  const [address] = await copied(page);

  const other = new Designer(await open(address.slice(address.indexOf('#'))));
  await other.expectZpl(VARIABLE);
  await expect(other.variables.getByLabel('name')).toHaveValue('Ann');
  await expect(other.tabs.last()).toContainText('Größe');
  expect(new URL(other.page.url()).hash).toBe(''); // so that a reload does not open it again
});

test('tells that a long link can be cut off, and when a link is damaged', async ({ design, open }) => {
  let seed = 1; // data that cannot be compressed
  const next = () => ((seed = (seed * 48271) % 2147483647) % 16).toString(16);
  const { page } = await design(`^FO1,1^GFA,8000,8000,20,${Array.from({ length: 16000 }, next).join('')}^FS`);
  await button(page, 'Share').click();
  await page.getByRole('menuitem', { name: 'Copy a link' }).click();
  await expect(page.getByText('Some programs cut off links')).toBeVisible();

  for (const hash of ['#zplz=abcd', `#zpl=${Buffer.from(' ').toString('base64')}`]) {
    const other = await open(hash);
    await expect(notice(other, 'The label in this link is damaged')).toBeVisible();
  }
});

test('copies and saves the label as an image, turned like the view', async ({ design }) => {
  const designer = await design(`${BOX}\n^FO120,110^FR^GB20,20,20^FS`);
  const { page } = designer;
  await designer.drawn(2);
  await button(page, 'Turn the view').click();
  await button(page, 'Share').click();
  const { name, content } = await saved(page, () => page.getByRole('menuitem', { name: 'Save as PNG' }).click());
  expect(name).toBe('Test.png');
  const png = PNG.sync.read(content);
  expect([png.width, png.height]).toEqual([300, 400]);
  const isBlack = (x, y) => png.data[(y * 300 + x) * 4] === 0; // of the label, before it was turned
  expect(isBlack(299 - 105, 105)).toBe(true);
  expect(isBlack(299 - 115, 125)).toBe(false); // the reversed part
  expect(isBlack(10, 10)).toBe(false);

  await button(page, 'Share').click();
  await page.getByRole('menuitem', { name: 'Copy as an image' }).click();
  await expect(notice(page, 'Copied')).toBeVisible();
  expect(await page.evaluate(() => window.copied[0].type)).toBe('image/png');
  await button(page, 'Copy ZPL').click();
  await expect.poll(() => page.evaluate(() => window.copied[1])).toContain(BOX);

  await page.evaluate(() => {
    navigator.clipboard.write = navigator.clipboard.writeText = () => Promise.reject(new Error('Not allowed'));
  });
  await button(page, 'Copy ZPL').click();
  await expect(notice(page, 'Your browser does not allow copying on this page')).toBeVisible();
  await button(page, 'Share').click();
  await page.getByRole('menuitem', { name: 'Copy as an image' }).click();
  await expect(notice(page, 'Save it as PNG instead')).toBeVisible();
});

test('the saved image has what moves or turns the whole label, like the print', async ({ design, open }) => {
  const imageOf = async (designer) => {
    await button(designer.page, 'Share').click();
    const save = () => designer.page.getByRole('menuitem', { name: 'Save as PNG' }).click();
    return PNG.sync.read((await saved(designer.page, save)).content);
  };
  const isBlack = (png, x, y) => png.data[(y * png.width + x) * 4] === 0;
  for (const [commands, x, y] of [
    ['', 10, 20],
    ['^LT40', 10, 60],
    ['^LS-40', 50, 20],
    ['^POI', 389, 279],
    ['^PMY', 389, 20],
  ]) {
    const designer = await design(`${commands}^FO10,20^GB1,1,1^FS`);
    const png = await imageOf(designer);
    expect(isBlack(png, x, y), commands).toBe(true);
    await expect(designer.page.getByText(/^Shown without/)).toHaveText(commands ? [`Shown without ${commands}`] : []);
  }

  // Without the printer, there is no image
  const designer = new Designer(await open(linkTo(label(BOX)), { allowed: /500/ }));
  await designer.page.route('**/draw', (route) => route.fulfill({ status: 500, json: { error: 'Out of order' } }));
  await button(designer.page, 'Share').click();
  await designer.page.getByRole('menuitem', { name: 'Copy as an image' }).click();
  await expect(notice(designer.page, 'Not copied: Out of order')).toBeVisible();
});

test('opens files with images in binary form, in other encodings and with other prefixes', async ({
  design,
  server,
}) => {
  const designer = await design('');
  const { page } = designer;
  const openFile = (name, ...parts) =>
    page.getByLabel('ZPL file').setInputFiles({ ...file(name, ''), buffer: Buffer.concat(parts.map(Buffer.from)) });
  const image = Uint8Array.from({ length: 256 }, (_, i) => i); // also has ^, ~ and line breaks
  const hex = Buffer.from(image).toString('hex').toUpperCase();

  await openFile('binary.zpl', '^XA^CI28^FO9,9^GFB,256,256,8,', image, '^FS^FO9,99^A0N,20^FDé^FS^XZ');
  await expect(notice(page, 'binary.zpl has binary images or files')).toBeVisible();
  await designer.expectZpl(`^FO9,9^GFA,256,256,8,${hex}^FS^FO9,99^A0N,20^FDé^FS^XZ`);
  await designer.drawn(2);
  await expect(designer.tabs.last().getByTitle('Not saved in a file')).toHaveCount(1);
  await button(page, 'Print').click();
  await expect.poll(() => server.printer.labels.length).toBe(1);
  expect(server.printer.renderErrors).toEqual([]);

  await openFile('stored.zpl', '~DYR:A,B,G,32,2,', image.subarray(0, 32), '\n^XA^FO9,9^XGR:A.GRF^FS^XZ');
  await designer.expectZpl(`~DYR:A,A,G,32,2,${hex.slice(0, 64)}\n^XA`);
  await openFile('old.zpl', '^XA^FO9,9^FDcaf', [0xe9], '^FS^XZ');
  await designer.expectZpl('^FDcafé^FS');
  await expect(notice(page, 'old.zpl is not in UTF-8')).toBeVisible();
  await openFile('compressed.zpl', '^XA^FO9,9^GFC,8,8,1,', image.subarray(0, 8), '^FS^XZ');
  await expect(notice(page, 'compressed.zpl has compressed binary data')).toBeVisible();

  await openFile('slash.zpl', '^CC/\n/XA/FO9,9/GB9,9,9/FS/XZ');
  await expect(designer.elements).toHaveCount(1);
  await expect(designer.tabs.last().getByTitle('Not saved in a file')).toHaveCount(0);
});

test('the menu closes with Escape, Tab and a click elsewhere', async ({ design }) => {
  const { page } = await design(BOX);
  const menu = page.getByRole('menu');
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => page.keyboard.press('Tab'),
    () => page.getByRole('heading', { name: 'On the label' }).click(),
  ]) {
    await button(page, 'Share').click();
    await expect(menu).toBeVisible();
    await close();
    await expect(menu).toHaveCount(0);
  }
});

test('keeps labels in tabs after a restart, and asks before changes are lost', async ({ design }) => {
  const designer = await design(VARIABLE, 'First');
  const { page, tabs } = designer;
  await designer.variables.getByLabel('name').fill('Ann');
  await page.getByLabel('ZPL file').setInputFiles([file('second.zpl', label(BOX))]);
  await expect(tabs).toHaveText(['First', 'second']);
  await tabs.first().click();
  await designer.expectZpl(VARIABLE);
  await page.waitForTimeout(400); // it is saved after a short pause
  await page.reload();
  await view(page, 'Designer').click();
  await expect(tabs).toHaveText(['First', 'second']);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(designer.variables.getByLabel('name')).toHaveValue('Ann');

  await button(page, 'Close First').click();
  await button(page, 'Cancel').click();
  await expect(tabs).toHaveCount(2);
  await tabs.first().click({ button: 'middle' });
  await page.getByRole('dialog').getByRole('button', { name: 'Close without saving' }).click();
  await expect(tabs).toHaveCount(0);
  await designer.expectZpl(BOX);
});

test('keeps labels without a table that is too large, and starts anew from damaged ones', async ({ design }) => {
  const designer = await design(VARIABLE);
  const { page } = designer;
  await page.evaluate(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      if (value.includes('Bob')) throw new DOMException('Full', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  });
  await page.getByLabel('Table file').setInputFiles(file('people.csv', 'name\nBob'));
  await expect(page.getByRole('dialog', { name: 'people.csv' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alert')).toContainText('The table of “Test” is too large');
  await designer.type('^XA^XZ');
  await page.waitForTimeout(400);
  await page.reload();
  await view(page, 'Designer').click();
  await designer.expectZpl('^XZ\n^XA^XZ');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(button(designer.variables, 'Remove the table')).toHaveCount(0);

  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) localStorage.setItem(key, '{"tabs":');
    localStorage.setItem('designs', '{"tabs":');
  });
  await page.reload();
  await view(page, 'Designer').click();
  await expect(designer.elements).toHaveCount(13);
});

test('keeps what was opened, changed and closed in two browser tabs', async ({ design, open }) => {
  const first = await design(VARIABLE, 'First');
  await first.page.getByLabel('ZPL file').setInputFiles([file('second.zpl', label(BOX))]);
  await expect(first.tabs).toHaveText(['First', 'second']);
  await first.page.waitForTimeout(400);
  const other = new Designer(await open());
  await view(other.page, 'Designer').click();
  await expect(other.tabs).toHaveText(['First', 'second']);

  await other.tabs.first().click();
  await other.variables.getByLabel('name').fill('Ann');
  await other.page.getByLabel('ZPL file').setInputFiles([file('third.zpl', label(BOX))]);
  await other.page.waitForTimeout(400);
  await button(first.page, 'Close second').click();
  await first.page.getByLabel('ZPL file').setInputFiles([file('fourth.zpl', label(BOX))]);
  await expect(first.tabs).toHaveText(['First', 'fourth']);
  await first.page.waitForTimeout(400);

  for (const { page, tabs, variables } of [first, other]) {
    await page.reload();
    await view(page, 'Designer').click();
    await expect(tabs).toHaveText(['First', 'third', 'fourth']);
    await tabs.first().click();
    await expect(variables.getByLabel('name')).toHaveValue('Ann');
  }
});

test('starts with one template, however many browser tabs have opened it', async ({ open }) => {
  const pages = [await open(), await open()];
  for (const page of pages) {
    await view(page, 'Designer').click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Shipping label');
    await page.waitForTimeout(400);
  }
  const [page] = pages;
  await page.reload();
  await view(page, 'Designer').click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Shipping label');
  await expect(page.getByRole('tab')).toHaveCount(0);
});

test('keeps both versions of a label that two browser tabs have changed', async ({ design, open }) => {
  const first = await design(VARIABLE, 'One');
  await first.page.waitForTimeout(400);
  const other = new Designer(await open());
  await view(other.page, 'Designer').click();
  await first.type('^XA^FDfirst^XZ');
  await first.page.waitForTimeout(400);
  await other.type('^XA^FDother^XZ');
  await expect(
    notice(other.page, 'Another tab of the browser has changed the same label. Yours is now “One (2)”.')
  ).toBeVisible();
  await expect(notice(first.page, 'Another tab')).toHaveCount(0);

  await other.page.reload();
  await view(other.page, 'Designer').click();
  await expect(other.tabs).toHaveText(['One', 'One (2)']);
  await other.expectZpl('^FDother');
  await other.tabs.first().click();
  await other.expectZpl('^FDfirst');
});

test('tells when a label is too large to be kept, and still keeps the others', async ({ design }) => {
  const { page, tabs } = await design(VARIABLE, 'Small');
  await page.evaluate(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      if (value.includes('^GB80')) throw new DOMException('Full', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  });
  await page.getByLabel('ZPL file').setInputFiles([file('large.zpl', label(BOX))]);
  const warning = page.getByRole('alert').filter({ hasText: 'large' });
  await expect(warning).toContainText('“large” is too large for this browser to keep. Open its file again');
  await page.getByLabel('Name', { exact: true }).fill('larger');
  await tabs.first().click();
  await page.getByLabel('Name', { exact: true }).fill('Smaller');
  await tabs.last().click();
  await page.getByRole('textbox', { name: 'ZPL of the label' }).click();
  await page.keyboard.type(' ');
  await expect(warning).toContainText(
    '“larger” is too large for this browser to keep. Save it, or its changes are lost'
  );
  await saved(page, () => button(page, 'Save').click());
  await expect(warning).toContainText('Open its file again');

  await tabs.first().click();
  await expect(warning).toBeVisible();
  await page.waitForTimeout(400);
  await page.reload();
  await view(page, 'Designer').click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Smaller');
  await expect(warning).toHaveCount(0);
});

test('keeps a table as soon as there is room for it', async ({ design }) => {
  const { page, tabs, variables } = await design('^FO20,20^A0N,30^FDplain^FS', 'Large');
  const other = file('other.zpl', label(VARIABLE));
  await page.getByLabel('ZPL file').setInputFiles([other]);
  // Only one of the two fits
  await page.evaluate(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      const others = Object.entries(this).filter(([each]) => each !== key);
      const isFull = [value, ...others.map(([, text]) => text)].filter((text) => /plain|Bob/.test(text)).length > 1;
      if (value.includes('Bob') && isFull) throw new DOMException('Full', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  });
  await page.getByLabel('Table file').setInputFiles(file('people.csv', 'name\nBob'));
  await expect(page.getByRole('dialog', { name: 'people.csv' })).toBeVisible();
  await page.keyboard.press('Escape');
  const warning = page.getByRole('alert').filter({ hasText: 'The table of “other” is too large' });
  await expect(warning).toBeVisible();

  await button(page, 'Close Large').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close without saving' }).click();
  await expect(tabs).toHaveCount(0); // a single one is not shown
  await expect(warning).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await view(page, 'Designer').click();
  await expect(button(variables, 'Remove the table')).toBeVisible();
});

test('takes over the labels of version 6.16 and older', async ({ design }) => {
  const designer = await design(BOX);
  const { page, tabs } = designer;
  await page.waitForTimeout(400);
  const old = {
    active: 1,
    tabs: [
      { name: 'One', zpl: label(BOX), values: {}, isSaved: true, isStart: false },
      { name: 'Two', zpl: label(VARIABLE), values: { name: 'Ann' }, isSaved: false, isStart: false },
    ],
  };
  await page.evaluate((text) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('designs', text);
  }, JSON.stringify(old));
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await view(page, 'Designer').click();
    await expect(tabs).toHaveText(['One', 'Two']);
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.last().getByTitle('Not saved in a file')).toHaveCount(1);
    await expect(tabs.first().getByTitle('Not saved in a file')).toHaveCount(0);
    await expect(designer.variables.getByLabel('name')).toHaveValue('Ann');
  }
});

test('takes over the label of version 6.9 and older', async ({ context, open }) => {
  await context.addInitScript((zpl) => {
    localStorage.setItem('design', JSON.stringify({ name: 'Old one', zpl, values: { name: 'Ann' } }));
  }, label(VARIABLE));
  const page = await open();
  await view(page, 'Designer').click();
  const designer = new Designer(page);
  await expect(designer.variables.getByLabel('name')).toHaveValue('Ann');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Old one');
  await designer.expectZpl(VARIABLE);
});

test('opens a second link in a tab of its own', async ({ design }) => {
  const designer = await design(BOX, 'One');
  await designer.page.evaluate((hash) => (location.hash = hash), linkTo(label(VARIABLE), 'Two'));
  await expect(designer.tabs).toHaveText(['One', 'Two']);
});

test('a new number for a field keeps its value while it is typed', async ({ design }) => {
  const designer = await design('^DFR:F.ZPL^FS\n^FO20,20^A0N,30^FN1"one"^FS\n^FO20,80^A0N,30^FN2"two"^FS');
  const value = (number) => designer.page.locator(`[id="value-^FN${number}"]`);
  await value(1).fill('AAA');
  await value(2).fill('BBB');
  await designer.select(1);
  const number = designer.property('Number (^FN)');
  await number.click();
  await number.press('ControlOrMeta+a');
  await number.pressSequentially('12'); // the first digit is the number of the other field
  await number.press('Enter');
  await expect(value(12)).toHaveValue('BBB');
  await expect(value(1)).toHaveValue('AAA');
});

test('makes a stored format with fields that are filled in, and prints it', async ({ design, server }) => {
  const designer = await design('^FO20,20^A0N,30^FDAnn^FS\n^FO20,80^A0N,30^FD{{city}}^FS\n^FO20,120^BQN,2,3^FDQA,x^FS');
  const { page, properties, variables } = designer;
  const slot = () => properties.getByLabel('Filled in when printed (^FN)');
  await designer.select(0);
  await slot().check();
  await designer.expectZpl('^XA\n^DFR:TEST.ZPL^FS\n^PW400');
  await designer.expectZpl('^A0N,30^FN1^FS');
  await expect(variables.getByLabel('^FN1')).toHaveValue('Ann'); // what it printed before
  await designer.property('Name').fill('Customer');
  await designer.expectZpl('^FN1"Customer"^FS');
  await designer.property('Number (^FN)').fill('7');
  await designer.property('Number (^FN)').press('Enter');
  await designer.expectZpl('^FN7"Customer"^FS');
  await expect(variables.getByLabel('Customer (^FN7)')).toHaveValue('Ann');
  await expect(designer.elements.first()).toHaveText('Customer');

  await designer.select(1);
  await slot().check();
  await designer.expectZpl('^FN1"city"^FS');
  await variables.getByLabel('city (^FN1)').fill('Bath');
  await designer.select(2);
  await slot().check();
  await variables.getByLabel('^FN2').fill('code');
  await button(page, 'Print').click();
  await expect(notice(page, 'Printer 1 stored R:TEST.ZPL and printed it')).toBeVisible();
  await expect.poll(() => server.printer.labels.length).toBe(1);
  expect(server.printer.labels[0].fields.map(({ data }) => data)).toEqual(['Ann', 'Bath', 'code']);

  // What an application sends
  await page.keyboard.press('Escape');
  await button(properties, 'Copy what prints it').click();
  const recall = '^XA\n^XFR:TEST.ZPL^FS\n^FN1^FDBath^FS\n^FN2^FDQA,code^FS\n^FN7^FDAnn^FS\n^XZ';
  expect((await copied(page)).at(-1)).toBe(recall);
  await designer.property('Stored as').fill('E:SHIP');
  await designer.expectZpl('^DFE:SHIP.ZPL^FS');
  await designer.property('Stored as').fill('no path?');
  await designer.expectZpl('^DFE:SHIP.ZPL^FS');
  await properties.getByLabel('Store it on the printer as a format').uncheck();
  await designer.expectZpl('^XA\n^PW400');
  await properties.getByLabel('Store it on the printer as a format').check();
  await designer.expectZpl('^XA\n^DFR:TEST.ZPL^FS\n^PW400');

  await designer.select(0);
  await slot().uncheck();
  await designer.expectZpl('^A0N,30^FDAnn^FS');
});

test('a new format field has a value of its own, also when other labels have some', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FDAnn^FS\n^XZ\n^XA\n^FO20,20^A0N,30^FDBob^FS');
  const { page, properties, variables } = designer;
  await designer.select(0);
  await properties.getByLabel('Filled in when printed (^FN)').check();
  await page.getByLabel('Label', { exact: true }).and(page.locator('select')).selectOption('Label 2 of 2');
  await designer.select(0);
  await properties.getByLabel('Filled in when printed (^FN)').check();
  await expect(variables.getByLabel('^FN2')).toHaveValue('Bob');
  await expect(variables.getByLabel('^FN1')).toHaveValue('Ann');
});

test('finds what does not fit in a stored format, and fills it in from a table', async ({ design, server }) => {
  const designer = await design('^DFR:A.ZPL^FS\n^FO20,20^A0N,60^FN1"Name"^FS');
  const { page, variables } = designer;
  await designer.drawn(1); // its name
  await expect(page.getByLabel('0 problems')).toBeVisible();
  const [x, y] = await designer.at(30, 40);
  await page.mouse.dblclick(x, y);
  const value = variables.getByLabel('Name (^FN1)');
  await expect(value).toBeFocused();
  await value.fill('Much too long for this label');
  await expect(page.getByLabel('1 problems')).toBeVisible();

  await page.getByLabel('Table file').setInputFiles(file('names.csv', 'Name\nAnn\nMuch too long for this label\nCy'));
  const dialog = page.getByRole('dialog', { name: 'names.csv' });
  await button(dialog, 'Check all rows').click();
  await expect(dialog.getByText('1 of 3 rows have problems')).toBeVisible();
  await button(dialog, 'Print 3 labels').click();
  await expect.poll(() => server.printer.labels.length).toBe(3);
  expect(server.printer.labels.map(({ fields }) => fields[0].data).reverse()).toEqual([
    'Ann',
    'Much too long for this label',
    'Cy',
  ]);
});

test('starts with the first label that prints something, as drivers send others before it', async ({
  open,
  server,
}) => {
  const second = '^XA^PW400^LL300^FO20,20^A0N,30^FDone^FS^XZ';
  const zpl = `^XA^LH0,0^CI0^XZ\n${second}\n`;
  const page = await open(linkTo(zpl));
  const designer = new Designer(page);
  const shown = page.getByLabel('Label', { exact: true }).and(page.locator('select'));
  await expect(designer.elements).toHaveText(['one']);
  await expect(shown).toHaveValue('1');
  // Print sends all labels, whichever is shown
  await shown.selectOption('Label 1 of 2');
  await expect(designer.elements).toHaveCount(0);
  await button(page, 'Print').click();
  await expect.poll(() => server.printer.labels.length).toBe(1);

  await page
    .getByLabel('ZPL file')
    .setInputFiles(file('driver.prn', zpl.replace(/\^/g, '+').replace('+XA', '^CC++XA')));
  await expect(designer.tabs).toHaveCount(2);
  await expect(designer.elements).toHaveText(['one']);
  await page.reload();
  await view(page, 'Designer').click();
  await expect(designer.elements).toHaveText(['one']);

  await view(page, 'Labels').click();
  await button(page, 'Design').click();
  await expect(designer.tabs).toHaveCount(3);
  await expect(designer.elements).toHaveText(['one']);

  await page.getByLabel('ZPL file').setInputFiles(file('nothing.zpl', '^XA^LH0,0^XZ^XA^CI28^XZ'));
  await expect(designer.tabs).toHaveCount(4);
  await expect(button(page, 'Print')).toBeDisabled();
});

test('reads tables that Excel saves as Unicode text', async ({ design }) => {
  const { page, variables } = await design(VARIABLE);
  const text = 'name\tsize\r\nJosé €\t1\r\nŁódź\t2\r\n';
  const little = Buffer.from(`\uFEFF${text}`, 'utf16le');
  const big = Buffer.from(little).swap16();
  for (const [name, bytes] of [
    ['little.txt', little],
    ['big.txt', big],
    ['unmarked.txt', little.subarray(2)],
    ['utf8.txt', Buffer.from(`\uFEFF${text}`)],
  ]) {
    await page.getByLabel('Table file').setInputFiles(file(name, bytes));
    await expect(page.getByRole('dialog', { name }).getByRole('button', { name: 'Print 2 labels' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(variables.getByLabel('name')).toHaveValue('José €');
    await expect(variables).toContainText('Row 1 of 2');
  }
});
