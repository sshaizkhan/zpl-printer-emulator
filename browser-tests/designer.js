/** What the tests of the label designer share. */
const { expect, test: base } = require('./app');

// Small, so that a dot of the label is several pixels wide
const SIZE = { width: 400, height: 300 };
const label = (fields) => `^XA\n^PW${SIZE.width}\n^LL${SIZE.height}\n${fields}\n^XZ\n`;
const linkTo = (zpl, name = 'Test') =>
  `#zpl=${encodeURIComponent(Buffer.from(zpl).toString('base64'))}&name=${encodeURIComponent(name)}`;

class Designer {
  constructor(page) {
    this.page = page;
    this.canvas = page.getByRole('application', { name: 'Label' });
    this.editor = page.getByRole('textbox', { name: 'ZPL of the label' });
    this.elements = page.getByRole('region', { name: 'On the label' }).getByRole('button');
    this.properties = page.getByRole('complementary', { name: 'Properties' });
    this.variables = page.getByRole('region', { name: 'Variables' });
    this.tabs = page.getByRole('tab');
  }

  async zpl() {
    return (await this.editor.locator('.cm-line').allTextContents()).join('\n');
  }

  /** Wait until the ZPL contains a text or matches a pattern. */
  async expectZpl(part) {
    await expect.poll(() => this.zpl())[part instanceof RegExp ? 'toMatch' : 'toContain'](part);
  }

  /** Wait until the elements are drawn, so that they can be clicked. */
  async drawn(count) {
    await expect(this.canvas.locator('canvas')).toHaveCount(count);
  }

  /** The place of a dot on the page, on a label of SIZE that is not turned. */
  async at(x, y) {
    const box = await this.canvas.locator('> div').boundingBox();
    const scale = box.width / SIZE.width;
    return [box.x + x * scale, box.y + y * scale];
  }

  async click(x, y) {
    await this.page.mouse.click(...(await this.at(x, y)));
  }

  async drag(from, to) {
    const { mouse } = this.page;
    await mouse.move(...(await this.at(...from)));
    await mouse.down();
    await mouse.move(...(await this.at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)));
    await mouse.move(...(await this.at(...to)));
    await mouse.up();
  }

  async select(...numbers) {
    for (const [i, number] of numbers.entries())
      await this.elements.nth(number).click({ modifiers: i ? ['Shift'] : [] });
  }

  property(name) {
    return this.properties.getByLabel(name, { exact: true });
  }

  /** A property with a list, whose label also contains the options. */
  choice(name) {
    return this.properties.getByRole('combobox', { name, exact: true });
  }

  /** Type a text into the editor, after what is there. */
  async type(text) {
    await this.editor.click();
    await this.page.keyboard.press('ControlOrMeta+End');
    await this.page.keyboard.type(text);
  }
}

const test = base.extend({
  /** Opens a label with fields in the designer. */
  design: async ({ open, server }, use) =>
    use(async (fields, name, options) => {
      server.printer.configure({ width: '50.05', height: '37.54', unit: '3' }); // like SIZE
      const page = await open(linkTo(label(fields), name), options);
      const designer = new Designer(page);
      await expect(designer.editor).toBeVisible();
      return designer;
    }),
});

module.exports = { Designer, expect, label, linkTo, SIZE, test };
