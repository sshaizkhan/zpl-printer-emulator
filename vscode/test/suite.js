/** Runs in VS Code, see run-in-vscode.mjs. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vscode = require('vscode');

const { commands, window, workspace, Uri } = vscode;
const inFolder = (name) => Uri.joinPath(workspace.workspaceFolders[0].uri, name);

async function until(find, what) {
  for (const end = Date.now() + 20_000; Date.now() < end;) {
    const found = await find();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${what}`);
}

const problemsOf = (uri) => vscode.languages.getDiagnostics(uri).map(({ message }) => message);
const tabs = () => window.tabGroups.all.flatMap((group) => group.tabs.map(({ label }) => label));

const tests = {
  async 'a mistake is marked, and goes away once it is corrected'() {
    const document = await workspace.openTextDocument(inFolder('typo.zpl'));
    assert.equal(document.languageId, 'zpl');
    const editor = await window.showTextDocument(document);
    const [problem] = await until(() => {
      const found = vscode.languages.getDiagnostics(document.uri);
      return found.length && found;
    }, 'a problem');
    assert.match(problem.message, /no command \^QQ/);
    assert.equal(document.getText(problem.range), '^QQ');
    await editor.edit((edit) => edit.replace(problem.range, '^FX fine^FS'));
    await until(() => !problemsOf(document.uri).length, 'no problems');
  },

  async 'the preview shows the active file, in the size that is chosen there'({ extension }) {
    const shown = [];
    await window.showTextDocument(await workspace.openTextDocument(inFolder('shelf.zpl')));
    await commands.executeCommand('zplPrinter.openPreview');
    const { preview } = extension;
    const show = preview.show;
    preview.show = function (content) {
      shown.push(content);
      return show.call(this, content);
    };
    const last = (test) => until(() => shown.length && test(shown.at(-1)), 'the preview');
    await last(({ name, result }) => name === 'shelf.zpl' && result.labels.length === 1);
    await until(() => tabs().includes('Preview shelf.zpl'), 'the title');
    const widthOf = ({ result }) => Buffer.from(result.labels[0].image).readUInt32BE(16);
    assert.equal(widthOf(shown.at(-1)), 406); // of ^PW

    // It follows the editor. What was chosen for a file counts more than the settings.
    await window.showTextDocument(await workspace.openTextDocument(inFolder('typo.zpl')), vscode.ViewColumn.One);
    await last(({ name }) => name === 'typo.zpl');
    assert.equal(widthOf(shown.at(-1)), 812);
    await extension.context.workspaceState.update(`size:${inFolder('typo.zpl')}`, { width: 50, unit: 'mm' });
    await workspace.getConfiguration('zplPrinter').update('density', 12, true); // prints again
    await last(({ size }) => size.density === 12 && size.unit === 'mm');
    assert.equal(widthOf(shown.at(-1)), 590);
    await workspace.getConfiguration('zplPrinter').update('density', undefined, true);
    await extension.context.workspaceState.update(`size:${inFolder('typo.zpl')}`, undefined);
  },

  async 'commands are listed, explained and formatted'() {
    const document = await workspace.openTextDocument({ language: 'zpl', content: '^xa^fo20,20^gb99,^fs^xz' });
    const at = (column) => new vscode.Position(0, column);
    const run = (name, ...options) => commands.executeCommand(`vscode.execute${name}`, document.uri, ...options);
    const { items } = await run('CompletionItemProvider', at(1), '^');
    assert.ok(items.some(({ label }) => label.label === '^FO'));
    const [hover] = await run('HoverProvider', at(5));
    assert.match(hover.contents[0].value, /Field origin/i);
    const help = await run('SignatureHelpProvider', at(17), ',');
    assert.equal(help.activeParameter, 1);
    const edits = await run('FormatDocumentProvider', { tabSize: 2, insertSpaces: true });
    const change = new vscode.WorkspaceEdit();
    change.set(document.uri, edits);
    await workspace.applyEdit(change);
    // New documents have the line breaks of the system
    assert.equal(document.getText().replaceAll('\r\n', '\n'), '^XA\n^FO20,20^GB99,^FS\n^XZ\n');
  },

  async 'labels are saved as images'({ extension }) {
    const target = inFolder('saved.png');
    const { showSaveDialog } = window;
    window.showSaveDialog = async () => target;
    try {
      await extension.saveImages(await workspace.openTextDocument(inFolder('shelf.zpl')));
      assert.equal(fs.readFileSync(target.fsPath).subarray(1, 4).toString(), 'PNG');
    } finally {
      window.showSaveDialog = showSaveDialog;
      fs.rmSync(target.fsPath, { force: true });
    }
  },

  async 'a label that is not saved is named, and the others keep their numbers'({ extension }) {
    const { showSaveDialog, showWarningMessage } = window;
    const messages = [];
    window.showSaveDialog = async () => inFolder('some.png');
    window.showWarningMessage = async (message) => messages.push(message);
    const label = (content) => `^XA^FO20,20${content}^FS^XZ`;
    const content = label('^A0N,40^FDA') + label('^BEN,40^FDletters') + label('^A0N,40^FDC');
    try {
      await extension.saveImages(await workspace.openTextDocument({ language: 'zpl', content }));
      const saved = [1, 2, 3].map((number) => fs.existsSync(inFolder(`some-${number}.png`).fsPath));
      assert.deepEqual(saved, [true, false, true]);
      assert.match(messages.join(), /^Saved 2 labels\. Label 2 is missing: /);
    } finally {
      Object.assign(window, { showSaveDialog, showWarningMessage });
      for (const number of [1, 3]) fs.rmSync(inFolder(`some-${number}.png`).fsPath, { force: true });
    }
  },
};

exports.run = async () => {
  const extension = await vscode.extensions.getExtension('sshaizkhan.zpl-printer').activate();
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try {
      await run(extension);
      console.log(`ok - ${name}`);
    } catch (err) {
      failed++;
      console.log(`not ok - ${name}\n${err.stack}`);
    }
  }
  if (failed) throw new Error(`${failed} failed`);
};
