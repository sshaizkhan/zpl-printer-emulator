// Elements of the label designer: adding, moving, resizing, arranging, and their properties
const { button, file, notice } = require('./app');
const { Designer, expect, label, linkTo, test } = require('./designer');

const BOX = '^FO100,100^GB80,60,60^FS';
const BOXES = '^FO20,20^GB40,40,40^FS\n^FO120,60^GB40,40,40^FS\n^FO300,200^GB40,40,40^FS';

const ELEMENTS = [
  ['Text', '^A0N,40^FDText^FS'],
  ['Text box', '^FB'],
  ['Barcode', '^BCN,80,Y,N^FD12345678^FS'],
  ['QR code', '^BQN,2,5^FDMA,https://example.com^FS'],
  ['Box', '^GB200,96,3^FS'],
  ['Line', '^GB320,3,3^FS'],
  ['Circle', '^GC96,3^FS'],
  ['Counter', '^SN0001,1,Y^FS'],
  ['Date, time', '^FC%^FD%Y-%m-%d %H:%M^FS'],
  ['Symbol', '^GSN,64,64^FDB^FS'],
  ['Text area', '^TBN'],
  ['Upright line', '^GB3,180,3^FS'],
  ['Diagonal', '^GD120,80,3,B,R^FS'],
  ['Ellipse', '^GE160,80,3^FS'],
  ['Format field', '^A0N,40^FN1^FS'],
];

test('adds every element, and the printer draws it', async ({ design }) => {
  const designer = await design('');
  await expect(designer.page.getByText('Nothing yet')).toBeVisible();
  const add = designer.page.getByRole('region', { name: 'Add' });
  await button(add, 'More').click();
  for (const [i, [name, zpl]] of ELEMENTS.entries()) {
    await button(add, name).click();
    await designer.expectZpl(zpl);
    await expect(designer.elements).toHaveCount(i + 1);
    await expect(designer.elements.last()).toHaveAttribute('aria-pressed', 'true');
  }
  await designer.drawn(ELEMENTS.length);
  await button(add, 'Fewer').click();
  await expect(button(add, 'Ellipse')).toHaveCount(0);
});

test('adds elements that look the same to a label in mm', async ({ design }) => {
  test.slow(); // 30 elements took up to 27 of the 30 seconds in WebKit on a slow computer
  const addAll = async (zpl) => {
    const designer = await design(zpl);
    const add = designer.page.getByRole('region', { name: 'Add' });
    await button(add, 'More').click();
    for (const [name] of ELEMENTS) await button(add, name).click();
    await designer.drawn(ELEMENTS.length);
    return designer.canvas.locator('canvas').evaluateAll((all) => all.map(({ width, height }) => [width, height]));
  };
  expect(await addAll('^MUM')).toEqual(await addAll(''));
});

test('adds an element to an empty text', async ({ design }) => {
  const designer = await design('');
  await designer.editor.click();
  await designer.page.keyboard.press('ControlOrMeta+a');
  await designer.page.keyboard.press('Delete');
  await button(designer.page, 'Text').click();
  await designer.expectZpl(/^\^XA\n\^CI28\n\^FO\d+,\d+\^A0N,40\^FDText\^FS\n\^XZ/);
});

test('pastes into an empty text, and sets its copies', async ({ design }) => {
  const designer = await design(BOX);
  const { keyboard } = designer.page;
  await designer.drawn(1);
  await designer.select(0);
  await designer.canvas.focus();
  await keyboard.press('ControlOrMeta+c');
  await designer.editor.click();
  await keyboard.press('ControlOrMeta+a');
  await keyboard.press('Delete');
  await designer.canvas.focus();
  await keyboard.press('ControlOrMeta+v');
  await designer.expectZpl('^XA\n^CI28\n^FO116,116^GB80,60,60^FS\n^XZ');
  await expect(designer.elements.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await designer.drawn(1);
  await keyboard.press('Escape');
  await designer.property('Copies').fill('3');
  await designer.expectZpl('^XA\n^PQ3\n^CI28');
  for (const text of ['^FO116,116^GB80,60,60^FS\n^XZ', '']) {
    await button(designer.page, 'Undo (Ctrl + Z)').click();
    await expect.poll(() => designer.zpl()).toMatch(text ? /^\^XA\n\^CI28/ : /^$/);
  }
});

test('works in the unit of the label, and keeps how copies look', async ({ design }) => {
  const designer = await design('^MUM\n^CF0,8\n^FO5,5^FDmm^FS\n^CF0,3');
  await designer.drawn(1);
  await designer.select(0);
  await button(designer.properties, 'Duplicate (Ctrl + D)').click();
  await designer.drawn(2);
  const [first, copy] = await designer.canvas.locator('canvas').evaluateAll((all) => all.map(({ height }) => height));
  expect(copy).toBe(first);
  await button(designer.page, 'Text').click();
  await designer.expectZpl(/\^MUD\^FO\d+,\d+\^A0N,40\^FDText\^FS\^MUM/);
});

test('puts an element where it is dropped', async ({ design }) => {
  const designer = await design('');
  const target = await designer.at(200, 150);
  const area = await designer.canvas.boundingBox();
  await button(designer.page, 'Circle').dragTo(designer.canvas, {
    targetPosition: { x: target[0] - area.x, y: target[1] - area.y },
  });
  await designer.expectZpl('^GC96');
  const [, x, y] = /\^FO(\d+),(\d+)\^GC/.exec(await designer.zpl());
  expect(Math.abs(x - 200)).toBeLessThanOrEqual(2);
  expect(Math.abs(y - 150)).toBeLessThanOrEqual(2);
});

test('moves an element with the mouse, and snaps to the edges of others', async ({ design }) => {
  const designer = await design(`${BOX}\n^FO300,200^GB50,50,50^FS`);
  await designer.drawn(2);
  await designer.page.keyboard.down('Alt'); // without snapping
  await designer.drag([140, 130], [180, 150]);
  await designer.page.keyboard.up('Alt');
  await designer.expectZpl('^FO140,120^GB80');

  await designer.drag([180, 150], [181, 231]); // its top is then one dot off that of the other
  await designer.expectZpl(/\^FO\d+,200\^GB80/);

  const before = await designer.zpl();
  await button(designer.page, 'Snap to other elements').click();
  await designer.drag([180, 230], [180, 227]);
  await expect.poll(() => designer.zpl()).not.toBe(before);
  await designer.expectZpl(/\^FO\d+,197\^GB80/);
});

/** Press the mouse button on the canvas. Resolves to the number of the mouse as a pointer, which differs by browser. */
async function pressed({ canvas, page }) {
  const id = canvas.evaluate(
    (element) =>
      new Promise((resolve) => {
        element.addEventListener('pointerdown', (event) => resolve(event.pointerId), { once: true });
        element.dataset.isReady = '';
      })
  );
  await expect(canvas).toHaveAttribute('data-is-ready', '');
  await page.mouse.down();
  await canvas.evaluate((element) => delete element.dataset.isReady);
  return id;
}

test('an element ends where the mouse button is released, however fast that is', async ({ design }) => {
  const designer = await design(BOX);
  await designer.drawn(1);
  const [from, half, to] = await Promise.all([designer.at(140, 130), designer.at(160, 150), designer.at(180, 170)]);
  await designer.page.keyboard.down('Alt'); // without snapping
  await designer.page.mouse.move(...from);
  const pointerId = await pressed(designer);
  await designer.page.mouse.move(...half);
  await designer.page.evaluate(
    ([x, y, pointerId]) => {
      const target = document.elementFromPoint(x, y);
      const at = { clientX: x, clientY: y, altKey: true, bubbles: true, pointerId };
      // Nothing is drawn between these two
      for (const type of ['pointermove', 'pointerup']) target.dispatchEvent(new PointerEvent(type, at));
    },
    [...to, pointerId]
  );
  await designer.page.mouse.up();
  await designer.page.keyboard.up('Alt');
  await designer.expectZpl('^FO140,140^GB80');
});

test('a click selects the element on top, and a click beside it none', async ({ design }) => {
  const designer = await design(`${BOX}\n^FO120,110^GB30,30,30^FS`);
  await designer.drawn(2);
  await designer.click(130, 120);
  await expect(designer.elements.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await designer.click(105, 150);
  await expect(designer.elements.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await designer.click(350, 280);
  await expect(designer.properties.getByRole('heading', { name: 'Label' })).toBeVisible();
});

test('selects several elements, and moves them together', async ({ design }) => {
  const designer = await design(BOXES);
  await designer.drawn(3);
  await designer.drag([5, 5], [180, 120]);
  await expect(designer.properties.getByRole('heading', { name: '2 elements' })).toBeVisible();

  await designer.page.keyboard.down('Shift');
  await designer.click(320, 220);
  await expect(designer.properties.getByRole('heading', { name: '3 elements' })).toBeVisible();
  await designer.click(320, 220);
  await expect(designer.properties.getByRole('heading', { name: '2 elements' })).toBeVisible();
  await designer.page.keyboard.up('Shift');

  await designer.page.keyboard.press('ArrowRight');
  await designer.page.keyboard.press('Shift+ArrowDown');
  await designer.expectZpl('^FO21,28^GB');
  await designer.expectZpl('^FO121,68^GB');
  await designer.expectZpl('^FO300,200^GB');
});

test('elements that move together keep their distance at the edge', async ({ design }) => {
  const designer = await design('^FO3,20^GB40,40,40^FS\n^FO63,60^GB40,40,40^FS');
  await designer.drawn(2);
  await designer.page.keyboard.press('ControlOrMeta+a');
  await designer.page.keyboard.press('Shift+ArrowLeft');
  await designer.expectZpl(/\^FO0,20\^GB[^]*\^FO60,60\^GB/);
  await button(designer.properties, 'Group (Ctrl + G)').click();
  await designer.drag([20, 40], [150, 10]);
  await designer.expectZpl(/\^FO\d+,0\D[^]*\^FO\d+,40\D/);
  const [first, second] = [...(await designer.zpl()).matchAll(/\^FO(\d+),/g)].map(([, x]) => Number(x));
  expect(second - first).toBe(60);
});

test('aligns and distributes elements', async ({ design }) => {
  const designer = await design(BOXES);
  await designer.drawn(3);
  await designer.page.keyboard.press('ControlOrMeta+a');
  await button(designer.properties, 'Same space between, horizontally').click();
  await designer.expectZpl('^FO160,60^GB');
  await button(designer.properties, 'Same space between, vertically').click();
  await designer.expectZpl('^FO160,110^GB');
  await button(designer.properties, 'Align top').click();
  await designer.expectZpl('^FO300,20^GB');

  // One element is aligned with the label
  await designer.select(0);
  for (const [name, position] of [
    ['Align right', '360,20'],
    ['Center horizontally', '180,20'],
    ['Align bottom', '180,260'],
    ['Center vertically', '180,130'],
    ['Align left', '0,130'],
  ]) {
    await button(designer.properties, name).click();
    await designer.expectZpl(`^FO${position}^GB`);
  }
});

test('resizes an element with its handles', async ({ design }) => {
  const designer = await design(BOX);
  await designer.drawn(1);
  await designer.click(140, 130);
  const handle = designer.canvas.locator('[data-handle=se]');
  const { x, y, width, height } = await handle.boundingBox();
  const [right, bottom] = await designer.at(200, 200);
  const [fromX, fromY] = await designer.at(180, 160);
  await designer.page.mouse.move(x + width / 2, y + height / 2);
  await designer.page.mouse.down();
  await designer.page.mouse.move(x + width / 2 + (right - fromX) / 2, y + height / 2);
  await designer.page.mouse.move(x + width / 2 + right - fromX, y + height / 2 + bottom - fromY);
  await designer.page.mouse.up();
  await designer.expectZpl(/\^GB100,100,/);
  await button(designer.page, 'Undo (Ctrl + Z)').click(); // all of it is one step
  await designer.expectZpl('^GB80,60,60');
});

test('copies, cuts, pastes, deletes and undoes with the keyboard', async ({ design }) => {
  const designer = await design(BOX);
  const { keyboard } = designer.page;
  await designer.drawn(1);
  await designer.click(140, 130);

  await keyboard.press('ControlOrMeta+c');
  await keyboard.press('ControlOrMeta+v');
  await expect(designer.elements).toHaveCount(2);
  await designer.expectZpl('^FO116,116^GB80');
  await keyboard.press('ControlOrMeta+d');
  await expect(designer.elements).toHaveCount(3);
  await keyboard.press('Delete');
  await expect(designer.elements).toHaveCount(2);
  await keyboard.press('ControlOrMeta+a');
  await keyboard.press('ControlOrMeta+x');
  await expect(designer.elements).toHaveCount(0);
  await keyboard.press('ControlOrMeta+v');
  await expect(designer.elements).toHaveCount(2);

  for (const count of [0, 2, 3, 2, 1]) {
    await keyboard.press('ControlOrMeta+z');
    await expect(designer.elements).toHaveCount(count);
  }
  await expect(button(designer.page, 'Undo (Ctrl + Z)')).toBeDisabled();
  await keyboard.press('ControlOrMeta+Shift+z');
  await expect(designer.elements).toHaveCount(2);
  await keyboard.press('ControlOrMeta+y');
  await expect(designer.elements).toHaveCount(3);
  await button(designer.page, 'Redo (Ctrl + Y)').click();
  await expect(designer.elements).toHaveCount(2);

  await designer.select(0);
  await keyboard.press('Escape');
  await expect(designer.properties.getByRole('heading', { name: 'Label' })).toBeVisible();
});

test('changes the order in which elements are printed', async ({ design }) => {
  const designer = await design('^FO9,9^GB50,50,3^FS\n^FO9,9^GC50,3^FS');
  await designer.select(0);
  await button(designer.properties, 'Print later, above others').click();
  await designer.expectZpl(/\^GC50[^]*\^GB50/);
  await button(designer.properties, 'Print earlier, below others').click();
  await designer.expectZpl(/\^GB50[^]*\^GC50/);
});

test('changes the text, size, font and direction of a text', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FDOld^FS');
  await designer.drawn(1);
  const [x, y] = await designer.at(30, 32);
  await designer.page.mouse.dblclick(x, y); // selects the text to type over it
  await designer.page.keyboard.type('New ^ text');
  await designer.expectZpl(/\^FH.?\^FDNew _5E text\^FS/i);
  await designer.property('Text').fill('Plain');
  await designer.property('Height').fill('5');
  await designer.expectZpl('^A0N,40');
  await designer.choice('Font').selectOption('D');
  await designer.expectZpl('^ADN,40');
  await button(designer.properties, '90°').click();
  await designer.expectZpl('^ADR,40');
  await designer.property('X').fill('10');
  await designer.expectZpl('^FO80,20^ADR');
  await designer.properties.getByLabel('Wrap in a text box').check();
  await designer.expectZpl('^FB');
  await designer.properties.getByLabel('White on black areas').check();
  await designer.expectZpl('^FR');
});

test('puts variables into a text', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FDHi ^FS');
  await expect(designer.variables).toContainText('Write {{name}} in a text');
  await designer.select(0);
  await designer.properties.getByLabel('Insert variable').selectOption('New variable');
  await designer.expectZpl('^FDHi {{variable1}}^FS');
  await designer.properties.getByLabel('Insert variable').selectOption('New variable');
  await designer.properties.getByLabel('Insert variable').selectOption('variable1');
  await designer.expectZpl('^FDHi {{variable1}}{{variable2}}{{variable1}}^FS');
  await designer.variables.getByLabel('variable2').fill('there');
  await expect(designer.variables.getByLabel('variable2')).toHaveValue('there');
});

test('changes the kind of a barcode, with data that suits it', async ({ design }) => {
  const designer = await design('^FO20,20^BY2^BCN,80,Y,N^FD12345678^FS');
  await designer.drawn(1);
  await designer.select(0);
  for (const [name, command] of [
    ['Code 39', '^B3N'],
    ['EAN-13', '^BEN'],
    ['GS1 DataBar', '^BRN'],
    ['Code 11', '^B1N'],
    ['QR code', '^BQN'],
    ['Data Matrix', '^BXN'],
  ]) {
    await designer.choice('Type').selectOption({ label: name });
    await designer.expectZpl(command);
    await designer.drawn(1);
    await expect(designer.canvas.getByTitle(/./)).toHaveCount(0); // no error
  }
});

test('marks an element that cannot be printed', async ({ design }) => {
  const designer = await design('^FO20,20^BEN,80^FDletters^FS\n^FO20,200^A0N,30^FD^FS');
  await expect(designer.canvas.locator('.border-dashed')).toHaveCount(2);
});

test('sets the size, the unit and the copies of the label', async ({ design, server }) => {
  const designer = await design(BOX);
  const { properties } = designer;
  await expect(designer.choice('Size')).toHaveValue('-1');
  await designer.choice('Size').selectOption('60 x 40 mm');
  await designer.expectZpl(/\^PW480\n\^LL320/);
  await designer.property('Width').fill('50');
  await designer.expectZpl('^PW400');
  await designer.property('Height').fill('30');
  await designer.expectZpl('^LL240');
  await designer.property('Copies').fill('3');
  await designer.expectZpl('^PQ3');
  await designer.property('Copies').fill('1');
  await expect.poll(() => designer.zpl()).not.toContain('^PQ');

  await button(properties, 'dots').click();
  await expect(designer.property('Width')).toHaveValue('400');
  await button(properties, 'inch').click();
  await expect(designer.property('Width')).toHaveValue('1.97');
  await designer.page.reload(); // the unit is kept
  await designer.page.getByRole('button', { name: 'Designer' }).click();
  await expect(designer.property('Width')).toHaveValue('1.97');

  await button(properties, 'Load paper of this size').click();
  await expect(button(properties, 'Load paper of this size')).toHaveCount(0);
  const { width, height, unit } = server.printer.settings;
  expect([width, height, unit]).toEqual(['50.05', '30.03', '3']);
});

test('turns and zooms the view, and shows the dot under the pointer', async ({ design }) => {
  const designer = await design(BOX);
  const { page, canvas } = designer;
  await designer.drawn(1);
  const zoom = page.getByTitle('Show one pixel for each dot');
  const fitting = await zoom.innerText();
  await button(page, 'Zoom in').click();
  await expect(zoom).not.toHaveText(fitting);
  await zoom.click();
  await expect(zoom).toHaveText('100%');
  await button(page, 'Zoom out').click();
  await expect(zoom).toHaveText('80%');
  await canvas.hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect(zoom).not.toHaveText('80%');
  await button(page, 'Show the whole label').click();
  await expect(zoom).toHaveText(fitting);

  await page.mouse.move(...(await designer.at(100.5, 50.5)));
  await expect(page.getByLabel('Pointer')).toHaveText('12.5, 6.3 mm = dot 100, 50');
  // After a quarter turn, the first dot is at the upper right
  for (const corner of ['right top', 'right bottom', 'left bottom', 'left top']) {
    await button(page, 'Turn the view').click();
    const { x, y, width, height } = await canvas.locator('> div').boundingBox();
    await page.mouse.move(
      corner.includes('left') ? x + 1 : x + width - 1,
      corner.includes('top') ? y + 1 : y + height - 1
    );
    await expect(page.getByLabel('Pointer')).toContainText(/dot [01], [01]$/); // Firefox rounds
  }
  await button(page, 'Turn the view').click();
  await designer.select(0);
  await page.locator('body').press('ArrowRight'); // is up on the label
  await designer.expectZpl('^FO100,99^GB');
});

test('shows the labels of a file one by one, and hides the ZPL', async ({ open }) => {
  const page = await open(linkTo('^XA^FO9,9^A0N,30^FDFirst^FS^XZ\n^XA^FO9,9^A0N,30^FDSecond^FS^FO9,90^GB9,9,9^FS^XZ'));
  const designer = new Designer(page);
  await expect(designer.elements).toHaveText(['First']);
  await page.getByLabel('Label', { exact: true }).and(page.locator('select')).selectOption('Label 2 of 2');
  await expect(designer.elements.first()).toHaveText('Second');
  await expect(designer.elements).toHaveCount(2);
  await page.getByTitle('Show the ZPL').click();
  await expect(designer.editor).toHaveCount(0);
});

test('draws text in white on black areas', async ({ design }) => {
  const designer = await design('^FO0,0^GB400,300,300^FS\n^FO20,20^A0N,90^FR^FDXXXX^FS');
  await designer.drawn(2);
  await expect(designer.canvas.locator('canvas.mix-blend-difference')).toHaveCount(1);
});

/** Drag a handle of the selected element by dots. */
async function dragHandle(designer, name, dx, dy) {
  const { mouse } = designer.page;
  const { x, y, width, height } = await designer.canvas.locator(`[data-handle=${name}]`).boundingBox();
  const [from, to] = [await designer.at(0, 0), await designer.at(dx, dy)];
  const start = [x + width / 2, y + height / 2];
  await mouse.move(...start);
  await mouse.down();
  await mouse.move(start[0] + (to[0] - from[0]) / 2, start[1] + (to[1] - from[1]) / 2);
  await mouse.move(start[0] + to[0] - from[0], start[1] + to[1] - from[1]);
  await mouse.up();
}
const sizeOf = (zpl) => {
  const [, total, bytesPerRow] = /\^GFA,(\d+),\d+,(\d+),/.exec(zpl).map(Number);
  return [bytesPerRow * 8, total / bytesPerRow];
};

test('resizes an image with its handles, and by typing its size', async ({ design }) => {
  const designer = await design(`^FO40,40^GFA,512,512,8,${'FFFFFFFFFFFFFFFF'.repeat(64)}^FS`); // 64 x 64
  // Rows are filled up to whole bytes. Browsers round the place of the pointer, so a dot more or less is fine.
  const expectSize = async (width, height) => {
    await expect.poll(async () => sizeOf(await designer.zpl())[0]).toBe(width);
    await expect.poll(async () => Math.abs(sizeOf(await designer.zpl())[1] - height)).toBeLessThanOrEqual(2);
  };
  await designer.drawn(1);
  await designer.click(60, 60);
  await dragHandle(designer, 'se', 60, 60);
  await expectSize(128, 124);
  await expect.poll(() => designer.canvas.locator('canvas').evaluate(({ height }) => height)).toBeGreaterThan(120);
  await dragHandle(designer, 'e', -64, 0);
  await expectSize(64, 124);
  await dragHandle(designer, 's', 0, -64);
  await expectSize(64, 60);

  await designer.property('Width').fill('12'); // mm, applied once it is typed
  await expectSize(64, 60);
  await designer.property('Width').press('Enter');
  await expectSize(96, 96);
  await designer.property('Height').fill('3.5');
  await designer.click(300, 250); // elsewhere
  await expectSize(32, 28);
  for (let i = 0; i < 5; i++) await button(designer.page, 'Undo (Ctrl + Z)').click();
  await expectSize(64, 64);
  await expect(button(designer.page, 'Undo (Ctrl + Z)')).toBeDisabled();
});

test('enlarges a stored graphic in whole steps', async ({ design, server }) => {
  const dots = `~DGR:DOT.GRF,128,4,${'FFFFFFFF'.repeat(32)}`; // 32 x 32
  await fetch(`${server.url}api/printers/${server.printer.id}/print`, { method: 'POST', body: dots });
  const designer = await design('^FO40,40^IMR:DOT.GRF^FS');
  await designer.drawn(1);
  await designer.click(50, 50);
  await dragHandle(designer, 'se', 40, 40);
  await designer.expectZpl('^XGR:DOT.GRF,2,2^FS');
  await dragHandle(designer, 'se', 5, 5); // not enough for another step
  await designer.property('Times higher').fill('3');
  await designer.expectZpl('^XGR:DOT.GRF,2,3^FS');
});

test('tells when the size of an image cannot be changed', async ({ design }) => {
  const designer = await design('^FO40,40^GFC,64,64,8,binary^FS');
  await designer.select(0);
  await designer.property('Width').fill('20');
  await designer.property('Width').press('Enter');
  await expect(designer.page.getByText('Not resized: The size of an image in binary form')).toBeVisible();
  await designer.expectZpl('^GFC,64,64,8,binary^FS');
});

test('groups elements, which are then selected, moved, aligned and copied as one', async ({ design }) => {
  const designer = await design(BOXES);
  const { page, properties } = designer;
  await designer.drawn(3);
  await designer.click(40, 40);
  await page.keyboard.press('ControlOrMeta+g'); // one element is no group
  await designer.select(0, 1);
  await page.keyboard.press('ControlOrMeta+g');
  await designer.expectZpl('^FO20,20^FXgroup 1^GB40,40,40^FS\n^FO120,60^FXgroup 1^GB40,40,40^FS\n^FO300');
  await expect(properties.getByText('Group of 2 elements')).toBeVisible();
  await expect(designer.canvas.locator('[data-group]')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await page.keyboard.down('Alt');
  await designer.drag([140, 80], [150, 90]);
  await page.keyboard.up('Alt');
  await designer.expectZpl(/\^FO(29|30|31),(29|30|31)\^FX.*\n\^FO(129|130|131),(69|70|71)\^FX/);
  await button(properties, 'Align left').click(); // with the label, as one
  await button(properties, 'Align top').click();
  await designer.expectZpl('^FO0,0^FXgroup 1^GB40,40,40^FS\n^FO100,40^FXgroup 1');
  await page.keyboard.press('ControlOrMeta+d');
  await designer.expectZpl('^FO16,16^FXgroup 2^GB40,40,40^FS\n^FO116,56^FXgroup 2');
  await page.keyboard.press('ControlOrMeta+z');

  // Shift adds or removes the whole group, and an area selects all of it
  await designer.click(320, 220);
  await page.keyboard.down('Shift');
  await designer.click(20, 20);
  await expect(properties.getByText('3 elements')).toBeVisible();
  await designer.click(20, 20);
  await page.keyboard.up('Shift');
  await expect(properties.getByRole('heading')).toHaveText('Box');
  await designer.drag([200, 10], [90, 100]);
  await expect(properties.getByText('Group of 2 elements')).toBeVisible();
});

test('a text can be typed right after a double click', async ({ design }) => {
  const designer = await design('^FO20,20^FXgroup 1^A0N,40^FDOne^FS\n^FO20,120^FXgroup 1^A0N,40^FDTwo^FS');
  await designer.drawn(2);
  await designer.click(26, 135);
  await expect(designer.properties.getByText('Group of 2 elements')).toBeVisible();
  // At once, before the browser draws again
  const focused = await designer.canvas.evaluate(
    (canvas, [clientX, clientY]) => {
      canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX, clientY }));
      return document.activeElement.id;
    },
    await designer.at(26, 135)
  );
  expect(focused).toBe('property-content');
});

test('one element of a group can be changed, and the group taken apart', async ({ design }) => {
  const designer = await design('^FO20,20^FXgroup 4^A0N,40^FDOne^FS\n^FO20,120^FXgroup 4^A0N,40^FDTwo^FS');
  const { page, properties } = designer;
  await designer.drawn(2);
  const [x, y] = await designer.at(26, 135);
  await page.mouse.dblclick(x, y);
  await expect(properties.getByLabel('Text', { exact: true })).toBeFocused();
  await expect(properties.getByLabel('Text', { exact: true })).toHaveValue('Two');
  await button(properties, 'Select its group').click();
  await button(properties, 'Ungroup (Ctrl + Shift + G)').click();
  await designer.expectZpl('^FO20,20^A0N,40^FDOne^FS\n^FO20,120^A0N,40^FDTwo^FS');
  await button(properties, 'Group (Ctrl + G)').click();
  await designer.expectZpl('^FO20,120^FXgroup 1^A0N');
  await page.keyboard.press('ControlOrMeta+Shift+g');
  await designer.expectZpl('^FO20,120^A0N');
});

test('a text that goes on after another one stays where it is when the order changes', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FD{{name}}^FS\n^FT^A0N,30^FDpaid^FS\n^FO20,90^GB50,50,3^FS');
  const { page, properties } = designer;
  await designer.drawn(3);
  await designer.elements.nth(1).click();
  await button(properties, 'Print later, above others').click();
  await designer.expectZpl(/\^GB50,50,3\^FS\s*\^FT\d\d+,43\^A0N,30\^FDpaid/);
  await expect(
    notice(page, 'A text that went on after another one has a fixed place now, whatever is filled in')
  ).toBeVisible();
});

test('draws each of more than a thousand elements once', async ({ design }) => {
  const designer = await design('^FO1,1^GB9,9,9^FS');
  const { page } = designer;
  await designer.drawn(1);
  const drawn = [];
  await page.route('**/draw', async (route) => {
    const { zpl } = route.request().postDataJSON();
    drawn.push(...zpl.filter((text) => text.includes('^GB5'))); // the first label can be drawn again
    await route.fulfill({ json: { pieces: zpl.map(() => ({ x: 1, y: 1, width: 8, height: 1, bits: '/w==' })) } });
  });
  const COUNT = 1100;
  const boxes = Array.from({ length: COUNT }, (_, i) => `^FO${i % 40},${Math.floor(i / 40)}^GB5,5,5^FS`);
  await page.getByLabel('ZPL file').setInputFiles([file('many.zpl', `^XA\n${boxes.join('\n')}\n^XZ`)]);
  await expect(designer.canvas.locator('canvas')).toHaveCount(COUNT, { timeout: 25_000 });
  await page.waitForTimeout(500);
  expect(drawn).toHaveLength(COUNT);
  expect(new Set(drawn).size).toBe(COUNT);
});

/** Take a handle of the selected element. Resolves to where it is, and the number of the pointer: [x, y, id]. */
async function takeHandle(designer, name) {
  const { x, y, width, height } = await designer.canvas.locator(`[data-handle=${name}]`).boundingBox();
  const at = [x + width / 2, y + height / 2];
  await designer.page.mouse.move(...at);
  return [...at, await pressed(designer)];
}

test('a resize ends when the button is released, wherever that is', async ({ design }) => {
  const designer = await design('^FO20,20^GB200,40,3^FS\n^FO20,200^A0N,30^FDOLD^FS');
  const { mouse } = designer.page;
  await designer.drawn(2);
  await designer.click(21, 40);
  // A box becomes a line, which has no handle there. Both directions end outside of the canvas.
  const [x] = await takeHandle(designer, 's');
  await mouse.move(x, 40);
  await designer.expectZpl('^GB200,1,3');
  await mouse.move(x, 20);
  await mouse.up();
  await mouse.move(...(await designer.at(200, 100)));
  await mouse.move(...(await designer.at(220, 120)));
  await designer.elements.nth(1).click();
  await designer.property('Text').fill('NEW TEXT');
  await designer.expectZpl('^GB200,1,3^FS\n^FO20,200^A0N,30^FDNEW TEXT^FS');
  const written = await designer.zpl();
  await mouse.move(...(await designer.at(200, 100)));
  await mouse.move(...(await designer.at(220, 120)));
  await designer.elements.nth(0).click(); // waits until all of that was handled
  expect(await designer.zpl()).toBe(written);

  await button(designer.page, 'Undo (Ctrl + Z)').click();
  await button(designer.page, 'Undo (Ctrl + Z)').click();
  await designer.expectZpl('^GB200,40,3');
  await designer.elements.nth(0).click();
  await takeHandle(designer, 'e');
  await mouse.move(300, 400); // left of the canvas
  await designer.expectZpl('^GB1,40,3');
  await mouse.up();
  await mouse.move(...(await designer.at(200, 100)));
  await designer.elements.nth(1).click();
  await designer.expectZpl('^GB1,40,3');
});

test('a gesture ends with a cancelled touch, another change and another label', async ({ design }) => {
  const designer = await design(BOX);
  const { page, canvas } = designer;
  await designer.drawn(1);
  const move = async (x, y) => page.mouse.move(...(await designer.at(x, y)));
  const start = async () => {
    await designer.elements.nth(0).click();
    return takeHandle(designer, 'se');
  };
  const [, , pointerId] = await start();
  await move(200, 200);
  await designer.expectZpl(/\^GB(99|100|101),(99|100|101),/);
  await canvas.dispatchEvent('pointercancel', { pointerId });
  await move(300, 250);
  await page.mouse.up();
  await designer.expectZpl(/\^GB(99|100|101),(99|100|101),/);

  // Something else changes the label meanwhile
  await start();
  await page.keyboard.press('ArrowRight');
  await designer.expectZpl('^FO101,100');
  await move(300, 250);
  await page.mouse.up();
  await designer.expectZpl(/\^FO101,100\^GB(99|100|101),(99|100|101),/);

  // Another label is opened meanwhile
  await start();
  await page.getByLabel('ZPL file').setInputFiles([file('other.zpl', label('^FO5,5^GB9,9^FS'))]);
  await expect(designer.tabs).toHaveCount(2);
  await designer.expectZpl('^FO5,5^GB9,9^FS');
  await move(200, 200);
  await move(210, 210);
  await page.mouse.up();
  await designer.elements.nth(0).click();
  await designer.expectZpl('^FO5,5^GB9,9^FS');
  await designer.tabs.nth(0).click();
  await designer.expectZpl('^FO101,100');
});

test('a second finger moves nothing', async ({ design }) => {
  const designer = await design('^FO20,20^GB60,60,60^FS');
  await designer.drawn(1);
  const before = await designer.zpl();
  const touch = (type, pointerId, [clientX, clientY]) =>
    designer.canvas.dispatchEvent(type, { pointerId, pointerType: 'touch', button: 0, buttons: 1, clientX, clientY });
  // The first one is the mouse, because a browser only captures pointers that there are
  await designer.page.mouse.move(...(await designer.at(300, 200)));
  await designer.page.mouse.down();
  await touch('pointerdown', 7, await designer.at(50, 50));
  await designer.page.mouse.move(...(await designer.at(350, 280)));
  await touch('pointermove', 7, await designer.at(10, 10));
  await touch('pointerup', 7, await designer.at(10, 10));
  await designer.page.mouse.up();
  await expect(designer.properties.getByRole('heading', { name: 'Label' })).toBeVisible();
  expect(await designer.zpl()).toBe(before);
  // And the next one can move it
  await designer.page.keyboard.down('Alt');
  await designer.drag([50, 50], [90, 90]);
  await designer.page.keyboard.up('Alt');
  await designer.expectZpl('^FO60,60^GB60');
});

test('each paste is a little further', async ({ design }) => {
  const designer = await design(BOX);
  const { keyboard } = designer.page;
  await designer.drawn(1);
  await designer.click(140, 130);
  await keyboard.press('ControlOrMeta+c');
  for (const at of ['116,116', '132,132', '148,148']) {
    await keyboard.press('ControlOrMeta+v');
    await designer.expectZpl(`^FO${at}^GB80`);
  }
  await keyboard.press('ControlOrMeta+c');
  await keyboard.press('ControlOrMeta+v');
  await designer.expectZpl('^FO164,164^GB80');
});

test('Ctrl + Z works after a checkbox, a list and a button', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FDOld^FS');
  const { page, properties } = designer;
  await designer.drawn(1);
  await designer.select(0);
  const before = await designer.zpl();
  for (const change of [
    () => properties.getByLabel('White on black areas').check(),
    () => designer.choice('Font').selectOption('D'),
    () => button(properties, '90°').click(),
  ]) {
    await designer.select(0);
    await change();
    await expect.poll(() => designer.zpl()).not.toBe(before);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => designer.zpl()).toBe(before);
  }
});

test('shows a recalled format filled in, and its values can be changed', async ({ open, server }) => {
  const format = '^XA^DFR:SHIP.ZPL^FS^PW400^LL300^FO20,20^A0N,60^FN1"Name"^FS^XZ\n';
  const recall = '^XA^PW400^LL300^XFR:SHIP.ZPL^FS^FN1^FDAlex^FS^XZ';
  server.printer.configure({ width: '50.05', height: '37.54', unit: '3' });
  const page = await open(linkTo(format + recall));
  const designer = new Designer(page);
  await page.getByLabel('Label', { exact: true }).and(page.locator('select')).selectOption('Label 2 of 2');
  await expect(designer.elements).toHaveText(['Format R:SHIP.ZPL', 'Alex']);
  await designer.drawn(1);
  await expect(designer.canvas.getByTitle(/./)).toHaveCount(0); // no error
  const before = await designer.zpl();
  await designer.drag([50, 45], [150, 145]);
  await expect(designer.properties.getByRole('heading', { name: 'Stored format' })).toBeVisible();
  expect(await designer.zpl()).toBe(before);
  const widthOf = () => designer.canvas.locator('canvas').evaluate(({ width }) => width);
  const width = await widthOf();
  await designer.property('Name (^FN1)').fill('Alexander');
  await designer.expectZpl('^FN1^FDAlexander^FS');
  await expect.poll(widthOf).toBeGreaterThan(width);

  // One that is only on the printer, which Print stores there
  const other = new Designer(await open(linkTo(recall)));
  await expect(other.canvas.getByTitle(/SHIP\.ZPL is not stored/)).toHaveCount(1);
  await button(page, 'Print').click();
  await expect.poll(() => server.printer.labels.length).toBe(1);
  await expect(other.page.getByLabel(/^\d+ problems$/)).toBeVisible(); // WebKit logs an error for a check that the reload ends
  await other.page.reload();
  await other.page.getByRole('button', { name: 'Designer' }).click();
  await other.drawn(1);
});

for (const width of [390, 1024, 1200]) {
  test(`tells what the canvas leaves out, and has the variables, at ${width} pixels`, async ({ open }) => {
    const page = await open(linkTo('^XA^LS5^POI^FO20,20^A0N,40^FD{{name}}^FS^XZ\n^XA^FO9,9^GB9,9^FS^XZ'));
    await page.setViewportSize({ width, height: 800 });
    const designer = new Designer(page);
    const text = page.getByText('Shown without ^LS5 ^POI');
    await text.scrollIntoViewIfNeeded();
    // All of it is there, and nothing is above it
    await expect
      .poll(() =>
        text.evaluate((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          const isSeen = [left + 2, right - 2].every(
            (x) => document.elementFromPoint(x, (top + bottom) / 2) === element
          );
          return isSeen && element.scrollWidth <= element.clientWidth;
        })
      )
      .toBe(true);
    await designer.variables.getByLabel('name').fill('Alex');
    await expect(designer.variables.getByLabel('name')).toHaveValue('Alex');
  });
}

test('moves a field that goes on after the last text from where it is printed', async ({ design }) => {
  const designer = await design('^FO20,20^A0N,30^FDHello^FS\n^FT^A0N,30^FDWorld^FS');
  await designer.drawn(2);
  await designer.select(1);
  await expect(designer.property('X')).toHaveValue('10.4'); // mm
  await designer.page.keyboard.press('ArrowRight');
  await designer.expectZpl('^FT84,43^A0N,30^FDWorld^FS');
});
