// The ZPL editor of the label designer
const { button } = require('./app');
const { Designer, expect, linkTo, test } = require('./designer');

const TEXT = '^FO20,20^A0N,30^FDHello^FS';

test('typing changes the label, and Undo in the editor takes it back', async ({ design }) => {
  const designer = await design(TEXT);
  const { page, editor } = designer;
  await editor.getByText('Hello').click();
  await page.keyboard.press('Home');
  await page.keyboard.type('^FO9,200^GB50,9,9^FS');
  await expect(designer.elements).toHaveText(['Filled box', 'Hello']);
  await page.keyboard.press('Enter'); // is a new line, and takes nothing from the list of commands
  await designer.expectZpl('^FO9,200^GB50,9,9^FS\n^FO20,20');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(designer.elements).toHaveText(['Hello']);
  await page.keyboard.press('ControlOrMeta+y');
  await expect(designer.elements).toHaveCount(2);
  await expect(editor).toBeFocused();
});

test('completes commands and variables', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FD{{customer}}^FS');
  const { page } = designer;
  await designer.type('^');
  await expect(page.getByRole('option').first()).toHaveText('^XAStart of a label');
  await page.keyboard.type('g');
  await page.getByRole('option', { name: '^GB' }).click();
  await designer.expectZpl(/\^GB$/);
  await page.keyboard.type('9,9^FD{{cu');
  await page.getByRole('option', { name: 'customer' }).click();
  await designer.expectZpl(/\{\{customer\}\}$/);
});

test('explains the command and the parameter at the caret', async ({ design }) => {
  const designer = await design(TEXT);
  const help = designer.page.getByRole('region', { name: 'Command' });
  await designer.type('^GB10,');
  await expect(help.getByRole('heading')).toHaveText('^GB Box or line');
  await expect(help.locator('[aria-current]')).toContainText('height: a number from');
  await designer.page.keyboard.type('5^FS ^HR');
  await expect(help).toContainText('Its parameters are in Zebra');
  await designer.page.keyboard.press('ControlOrMeta+Home');
  await expect(help).toHaveCount(0);
  await expect(designer.page.getByText('Type ^ for a list of the commands.')).toBeVisible();
});

test('the caret selects the element, and an element marks its ZPL', async ({ design }) => {
  const designer = await design(`${TEXT}\n^FO20,90^GB50,9,9^FS`);
  await designer.editor.getByText('Hello').click();
  await expect(designer.elements.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await designer.select(1);
  await expect(designer.editor.locator('.zpl-selected').first()).toBeVisible();
  const marked = await designer.editor.locator('.zpl-selected').allTextContents();
  expect(marked.join('')).toBe('^FO20,90^GB50,9,9^FS');
});

test('lists mistakes, and shows where they are', async ({ design }) => {
  const designer = await design(`${TEXT}\n^FO390,20^GB{{size}},50,9^FS\n^FO20,200^QQ^FS`);
  const problems = designer.page.getByRole('region', { name: 'Problems' });
  await designer.variables.getByLabel('size').fill('50');
  const cutOff = problems.getByRole('button').filter({ hasText: 'does not fit' });
  await expect(cutOff).toContainText('line 5');
  await expect(designer.editor.locator('.cm-lintRange').first()).toBeVisible();
  await cutOff.click();
  await expect(designer.elements.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(designer.editor.locator('.cm-activeLine')).toContainText('{{size}}');
});

test('reads other prefixes and separators, and writes the usual ones after a change', async ({ open, server }) => {
  const typed =
    '^CC/\n/CD;\n/XA\n/PW400\n/LL300\n/FO20;30/A0N;30/FD1,5 {{who}}/FS\n/FO20;90/QQ/FS\n/FO9;200/GB50;9;9/FS\n/XZ';
  const designer = new Designer(await open(linkTo(typed)));
  const { page, editor } = designer;
  await designer.drawn(2);
  await expect(page.getByText('This ZPL has other prefixes')).toBeVisible();
  await designer.variables.getByLabel('who').fill('a^b/c;d');
  await expect(designer.elements.nth(0)).toHaveText('1,5 {{who}}');
  await designer.select(0);
  await expect(editor.locator('.zpl-selected').first()).toBeVisible();
  expect((await editor.locator('.zpl-selected').allTextContents()).join('')).toBe('/FO20;30/A0N;30/FD1,5 {{who}}/FS');
  await editor.getByText('/GB50').click();
  await expect(designer.elements.last()).toHaveAttribute('aria-pressed', 'true');
  const problems = page.getByRole('region', { name: 'Problems' });
  await expect(problems.getByRole('button').filter({ hasText: 'QQ' })).toContainText('line 7');

  await button(page, 'Print').click();
  await expect.poll(() => server.printer.labels.length).toBe(1);
  expect(server.printer.labels[0].zpl).toContain('^FD1,5 a_5Eb/c;d^FS');
  expect(await designer.zpl()).toBe(typed); // still as it was typed

  await designer.canvas.focus();
  await page.keyboard.press('ArrowRight');
  await designer.expectZpl('^FO10,200^GB50,9,9^FS');
  await designer.expectZpl('^FO20,30^A0N,30^FD1,5 {{who}}^FS');
  await expect(page.getByText('This ZPL has other prefixes')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => designer.zpl()).toBe(typed);
});

test('puts each field on a line of its own', async ({ design }) => {
  const designer = await design(`${TEXT}^FO1,1\n^GB9,9,9^FS`);
  await button(designer.page, 'Beautify').click();
  await designer.expectZpl(`${TEXT}\n^FO1,1^GB9,9,9^FS\n^XZ`);
  await expect(designer.elements).toHaveCount(2);
});

test('folds labels and long lines, and searches', async ({ design }) => {
  const designer = await design(`${TEXT}\n^FO9,90^GFA,200,200,10,${'F0'.repeat(200)}^FS`);
  const { page, editor } = designer;
  const placeholder = editor.locator('.cm-foldPlaceholder');
  await editor.getByText('^GF').first().click();
  await page.keyboard.press('ControlOrMeta+Alt+['); // folds all
  await expect(placeholder).toHaveCount(1);
  await placeholder.click();
  await expect(placeholder).toHaveCount(0);
  await page.getByTitle('Fold line').last().click();
  await expect(placeholder).toHaveCount(1);

  await editor.click();
  await page.keyboard.press('ControlOrMeta+f');
  await page.getByPlaceholder('Find').pressSequentially('Hello');
  await expect(page.locator('.cm-searchMatch')).toHaveCount(1);
});
