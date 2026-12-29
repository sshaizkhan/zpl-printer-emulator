import * as vscode from 'vscode';
import { beautify } from '../../core/designer/format.mjs';
import { commandAt, complete, explain, parametersAt } from './language.mjs';
import { Preview, VIEW_TYPE } from './preview.mjs';
import { Printer } from './printer.mjs';
import { toPrinter, withSize } from './settings.mjs';

const LANGUAGE = 'zpl';
const DELAY = 200; // ms after the last change
const MAX_TOLD = 3; // problems in a message
const MAX_SAVED = 500; // labels, which must be drawn before the printer counts as hung
const { Uri, window, workspace } = vscode;

const isZpl = (document) => document?.languageId === LANGUAGE;
const nameOf = (uri) => uri.path.split('/').at(-1);

const noLabels = ({ message }) => ({ labels: [], failed: [], errors: [message], isCut: false, left: 0 });

// What of the ZPL was not printed, or an empty text
function describeMissing({ failed, errors, left }) {
  const known = new Set(failed.map(({ message }) => message));
  const problems = [
    ...failed.map(({ number, message }) => `Label ${number} is missing: ${message}`),
    ...errors.filter((message) => !known.has(message)),
  ];
  const more = problems.length > MAX_TOLD ? [`${problems.length - MAX_TOLD} more problems`] : [];
  const cut = left
    ? [`${left} more ${left === 1 ? 'label is' : 'labels are'} not saved, because there are too many`]
    : [];
  return [...problems.slice(0, MAX_TOLD), ...more, ...cut].join('. ');
}

class Extension {
  constructor(context) {
    this.context = context;
    this.printer = new Printer();
    this.problems = vscode.languages.createDiagnosticCollection(LANGUAGE);
    this.preview = null;
    this.shown = null; // the document in the preview
    this.timers = new Map(); // of documents that have changed
    this.busy = new Map(); // of documents that are checked or printed: whether they have changed since
    context.subscriptions.push(this.printer, this.problems);
  }

  /** The size that was chosen in the preview of a document counts more than the settings. */
  sizeOf({ uri }) {
    const settings = workspace.getConfiguration('zplPrinter', uri);
    const [width, height, unit, density, sizeFromZpl] = ['width', 'height', 'unit', 'density', 'sizeFromZpl'].map(
      (name) => settings.get(name)
    );
    const defaults = { width: 4, height: 6, unit: 'in', density: 8, sizeFromZpl: true };
    const configured = withSize(defaults, { width, height, unit, density, sizeFromZpl });
    return withSize(configured, this.context.workspaceState.get(`size:${uri}`));
  }

  /** Checks and prints a document soon. */
  update(document, delay = 0) {
    if (!isZpl(document)) return;
    const key = String(document.uri);
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.run(document);
      }, delay)
    );
  }

  updateAll() {
    for (const document of workspace.textDocuments) this.update(document);
  }

  // A slow document is not printed for every letter: what has changed meanwhile counts once
  async run(document) {
    const key = String(document.uri);
    if (this.busy.has(key)) {
      this.busy.set(key, true);
      return;
    }
    this.busy.set(key, false);
    try {
      await this.show(document);
      await this.check(document);
    } finally {
      const hasChanged = this.busy.get(key);
      this.busy.delete(key);
      if (hasChanged && !document.isClosed) this.run(document);
    }
  }

  async check(document) {
    if (document.isClosed) return;
    if (!workspace.getConfiguration('zplPrinter', document.uri).get('check')) {
      this.problems.delete(document.uri);
      return;
    }
    const { version } = document;
    const found = await this.printer.check(document.getText(), toPrinter(this.sizeOf(document))).catch((err) => {
      console.error(err);
      return [];
    });
    if (document.isClosed || document.version !== version) return;
    const { Error, Warning, Information } = vscode.DiagnosticSeverity;
    this.problems.set(
      document.uri,
      found.map(({ severity, message, start, end }) => {
        const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
        const level = { error: Error, warning: Warning, info: Information }[severity];
        return Object.assign(new vscode.Diagnostic(range, message, level), { source: 'ZPL' });
      })
    );
  }

  async show(document) {
    if (!this.preview || document !== this.shown) return;
    const size = this.sizeOf(document);
    const result = await this.printer.print(document.getText(), toPrinter(size)).catch(noLabels);
    if (document !== this.shown) return;
    this.preview?.show({ name: nameOf(document.uri), uri: String(document.uri), size, result });
  }

  createPreview(create) {
    this.preview = create(this.context.extensionUri, {
      onSize: async (size) => {
        const document = this.shown;
        if (!document) return;
        await this.context.workspaceState.update(`size:${document.uri}`, withSize(this.sizeOf(document), size));
        this.update(document);
      },
      onSave: () => this.shown && this.saveImages(this.shown),
      onReady: () => this.shown && this.update(this.shown),
      onClose: () => {
        this.preview = null;
        this.shown = null;
      },
    });
  }

  follow(document) {
    if (!this.preview || !isZpl(document) || document === this.shown) return;
    this.shown = document;
    this.update(document);
  }

  async openPreview(uri) {
    let document = window.activeTextEditor?.document;
    if (uri instanceof Uri && String(document?.uri) !== String(uri)) {
      document = await workspace.openTextDocument(uri);
      await window.showTextDocument(document);
    }
    if (!document) return;
    if (this.preview) this.preview.reveal();
    else this.createPreview(Preview.open);
    this.follow(document);
  }

  async restorePreview(panel, state) {
    const document = await workspace.openTextDocument(Uri.parse(state?.uri ?? '')).then(
      (found) => found,
      () => null // it was deleted
    );
    if (!isZpl(document) || this.preview) {
      panel.dispose();
      return;
    }
    this.createPreview((extensionUri, events) => new Preview(panel, extensionUri, events));
    this.follow(document);
  }

  async saveImages(document) {
    const result = await this.printer
      .print(document.getText(), toPrinter(this.sizeOf(document)), MAX_SAVED)
      .catch(noLabels);
    const { labels, failed, errors } = result;
    if (!labels.length) {
      window.showErrorMessage(errors[0] ?? 'This ZPL prints no label');
      return;
    }
    const name = nameOf(document.uri).replace(/\.[^.]*$/, '') || 'label';
    const folder =
      document.uri.scheme === 'untitled' ? workspace.workspaceFolders?.[0]?.uri : Uri.joinPath(document.uri, '..');
    const target = await window.showSaveDialog({
      defaultUri: folder && Uri.joinPath(folder, `${name}.png`),
      filters: { 'PNG image': ['png'] },
      title: labels.length > 1 ? `Save ${labels.length} labels, with a number after the name` : 'Save the label',
    });
    if (!target) return;
    const path = target.path.replace(/\.png$/i, '');
    const isNumbered = labels.length + failed.length > 1;
    const files = labels.map(({ number }) => target.with({ path: `${path}${isNumbered ? `-${number}` : ''}.png` }));
    if (files.length > 1) {
      // The dialog has only asked about the name without a number
      const states = await Promise.all(
        files.map((file) =>
          workspace.fs.stat(file).then(
            () => true,
            () => false
          )
        )
      );
      const count = states.filter(Boolean).length;
      const replace = 'Replace';
      if (count && (await window.showWarningMessage(`Replace ${count} images?`, { modal: true }, replace)) !== replace)
        return;
    }
    await Promise.all(files.map((file, i) => workspace.fs.writeFile(file, labels[i].image)));
    const what = files.length > 1 ? `${files.length} labels` : nameOf(files[0]);
    const missing = describeMissing(result);
    if (missing) window.showWarningMessage(`Saved ${what}. ${missing}`);
    else window.setStatusBarMessage(`Saved ${what}`, 5000);
  }
}

const rangeOf = (document, { start, end }) => new vscode.Range(document.positionAt(start), document.positionAt(end));

function registerLanguage() {
  const { languages } = vscode;
  return [
    languages.registerCompletionItemProvider(
      LANGUAGE,
      {
        provideCompletionItems(document, position) {
          const offset = document.offsetAt(position);
          const found = complete(document.getText(), offset);
          if (!found) return undefined;
          const range = rangeOf(document, { start: found.start, end: offset });
          return found.commands.map(({ name, label, order }) => {
            const item = new vscode.CompletionItem(
              { label: name, description: label },
              vscode.CompletionItemKind.Keyword
            );
            return Object.assign(item, { range, sortText: order, filterText: name });
          });
        },
        resolveCompletionItem: (item) =>
          Object.assign(item, { documentation: new vscode.MarkdownString(explain(item.label.label)) }),
      },
      '^',
      '~'
    ),
    languages.registerHoverProvider(LANGUAGE, {
      provideHover(document, position) {
        const command = commandAt(document.getText(), document.offsetAt(position));
        const text = command && explain(command.name);
        return text && new vscode.Hover(new vscode.MarkdownString(text), rangeOf(document, command));
      },
    }),
    languages.registerSignatureHelpProvider(
      LANGUAGE,
      {
        provideSignatureHelp(document, position) {
          const found = parametersAt(document.getText(), document.offsetAt(position));
          if (!found) return undefined;
          const signature = new vscode.SignatureInformation(found.label);
          signature.parameters = found.parameters.map(
            ({ range, text }) => new vscode.ParameterInformation(range, text)
          );
          const help = new vscode.SignatureHelp();
          return Object.assign(help, {
            signatures: [signature],
            activeSignature: 0,
            activeParameter: found.active,
          });
        },
      },
      ','
    ),
    languages.registerDocumentFormattingEditProvider(LANGUAGE, {
      provideDocumentFormattingEdits(document) {
        const text = document.getText();
        return [vscode.TextEdit.replace(rangeOf(document, { start: 0, end: text.length }), beautify(text))];
      },
    }),
  ];
}

export function activate(context) {
  const extension = new Extension(context);
  const { commands } = vscode;
  context.subscriptions.push(
    ...registerLanguage(),
    commands.registerCommand('zplPrinter.openPreview', (uri) => extension.openPreview(uri)),
    commands.registerCommand('zplPrinter.saveImages', () => {
      const document = window.activeTextEditor?.document;
      return isZpl(document) ? extension.saveImages(document) : undefined;
    }),
    window.registerWebviewPanelSerializer(VIEW_TYPE, {
      deserializeWebviewPanel: (panel, state) => extension.restorePreview(panel, state),
    }),
    window.onDidChangeActiveTextEditor((editor) => extension.follow(editor?.document)),
    workspace.onDidOpenTextDocument((document) => extension.update(document)),
    workspace.onDidChangeTextDocument(({ document }) => extension.update(document, DELAY)),
    workspace.onDidCloseTextDocument((document) => extension.problems.delete(document.uri)),
    workspace.onDidChangeConfiguration((event) => event.affectsConfiguration('zplPrinter') && extension.updateAll())
  );
  extension.updateAll();
  return { extension }; // for the tests
}
