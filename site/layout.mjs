import { escapeHtml } from './html.mjs';

export const ORIGIN = 'https://sshaizkhan.github.io';
export const BASE = '/zpl-printer-emulator/';
const REPOSITORY = 'https://github.com/sshaizkhan/zpl-printer-emulator';

/** A complete page. path is below BASE, such as guides/ */
export const layout = ({ path, title, description, content }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${ORIGIN}${BASE}${path}">
<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${ORIGIN}${BASE}${path}">
<meta property="og:image" content="${ORIGIN}${BASE}banner.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="${BASE}icon.svg">
<link rel="stylesheet" href="${BASE}site.css">
</head>
<body>
<header>
  <nav>
    <a class="home" href="${BASE}guides/"><img src="${BASE}icon.svg" alt="" width="28" height="28">ZPL Printer Emulator</a>
    <a href="${BASE}guides/"${path.startsWith('guides/') ? ' aria-current="true"' : ''}>Guides</a>
    <a href="${BASE}accuracy/"${path.startsWith('accuracy/') ? ' aria-current="true"' : ''}>Accuracy</a>
    <a href="${BASE}">Online demo</a>
    <a href="${REPOSITORY}">GitHub</a>
  </nav>
</header>
<main>
${content}
</main>
<footer>
  <p>ZPL Printer Emulator is a free, open source virtual Zebra printer for testing.
  <a href="${REPOSITORY}#quick-start">Install it</a> or <a href="${BASE}">try it in the browser</a>.</p>
  <p>Not affiliated with Zebra Technologies. Zebra and ZPL are trademarks of their owners.
  <a href="${BASE}licenses/THIRD_PARTY.txt">Licences</a></p>
</footer>
</body>
</html>
`;
