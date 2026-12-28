import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { DENSITIES } from './settings.mjs';

export const VIEW_TYPE = 'zplPrinter.preview';

const DPI = { 6: 152, 8: 203, 12: 300, 24: 600 };

function html(webview, extensionUri) {
  const media = (name) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', name));
  const nonce = randomBytes(16).toString('hex');
  const policy = `default-src 'none'; img-src data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'`;
  const densities = DENSITIES.map((value) => `<option value="${value}">${DPI[value]} dpi</option>`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="${media('preview.css')}">
  <title>Label preview</title>
</head>
<body>
  <form id="size" aria-label="Label size">
    <span class="group">
      <input id="width" type="number" min="0.1" step="any" required aria-label="Width" title="Width">
      <span aria-hidden="true">×</span>
      <input id="height" type="number" min="0.1" step="any" required aria-label="Height" title="Height">
      <select id="unit" aria-label="Unit" title="Unit">
        <option>in</option><option>cm</option><option>mm</option>
      </select>
    </span>
    <select id="density" aria-label="Print density" title="Print density">${densities.join('')}</select>
    <label title="Labels with ^PW or ^LL have the size that these commands set">
      <input id="sizeFromZpl" type="checkbox">Use ^PW and ^LL
    </label>
    <span class="space"></span>
    <select id="zoom" aria-label="Zoom" title="Zoom">
      <option value="fit">Whole label</option><option value="width">Full width</option><option>50%</option><option>100%</option><option>200%</option>
    </select>
    <button id="save" type="button">Save PNG</button>
  </form>
  <ul id="errors" role="alert"></ul>
  <main id="labels" aria-live="polite"></main>
  <script nonce="${nonce}" src="${media('preview.js')}"></script>
</body>
</html>`;
}

/**
 * The preview beside the editor. There is one, which shows the ZPL that was active last.
 * Events: onSize(size), onSave(), onReady() when it can show something, and onClose().
 */
export class Preview {
  constructor(panel, extensionUri, { onSize, onSave, onReady, onClose }) {
    this.panel = panel;
    this.isClosed = false;
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
    };
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'dist', 'icon.png');
    panel.webview.onDidReceiveMessage(({ type, size }) => {
      if (type === 'size') onSize(size);
      if (type === 'save') onSave();
      if (type === 'ready') onReady();
    });
    panel.onDidDispose(() => {
      this.isClosed = true;
      onClose();
    });
    panel.webview.html = html(panel.webview, extensionUri);
  }

  static open(extensionUri, events) {
    const column = { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true };
    return new Preview(vscode.window.createWebviewPanel(VIEW_TYPE, 'Label Preview', column), extensionUri, events);
  }

  reveal() {
    this.panel.reveal(undefined, true);
  }

  /** result is that of print.mjs, and uri is that of the document, to restore the preview after a restart. */
  show({ name, uri, size, result }) {
    if (this.isClosed) return;
    this.panel.title = `Preview ${name}`;
    const labels = result.labels.map(({ image, copies, texts }) => ({
      image: `data:image/png;base64,${Buffer.from(image).toString('base64')}`,
      copies,
      description: texts.join(', ').slice(0, 500),
    }));
    this.panel.webview.postMessage({ uri, size, labels, errors: result.errors, isCut: result.isCut });
  }
}
