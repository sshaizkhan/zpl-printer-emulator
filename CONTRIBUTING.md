# Contributing

Bug reports and pull requests are welcome. For a rendering or printing bug, include the ZPL you sent.

You need Node.js 20 or later.

## Web app (`web/`)

```bash
cd web && npm install && npm run install:all
```

```bash
npm run dev
```

The UI is at `http://localhost:3000`, and the API at `http://localhost:4000`. To run it as in production, use `npm run build` and `npm start`; both are then on port 4000.

Run the tests before opening a pull request. They need no internet access:

```bash
cd core && npm test
```

```bash
cd web/server && npm test
```

The JavaScript client is tested against the server, so run this after the two above:

```bash
cd js-client && npm test
```

## Code checks

CI also checks all code with ESLint and its formatting with Prettier. It fails when a lockfile does not match its `package.json`:

```bash
yarn install && yarn lint && yarn check-format
```

This formats the code:

```bash
yarn format
```

## Desktop app (`main.js`, `ZPLPrinter/`)

```bash
yarn install
```

```bash
yarn start
```

`yarn make` builds installers for your operating system.

With Node.js 22 or later, this checks that the packaged app starts, answers and prints. Stop anything that uses port 9100 first:

```bash
yarn package && node scripts/smoke-desktop.js
```

## Good to know

| Folder | What it holds |
|---|---|
| `core/` | The printer itself: receives data, answers commands, renders and saves labels |
| `core/designer/` | The label designer without its user interface: templates, ZPL, drawing and dragging |
| `core/flags.json` | Every simulated fault, with its label, its bit in `~HQES` and whether it stops printing |
| `web/server/` | HTTP API and Socket.IO. `api.js` has all routes |
| `web/client/` | Web UI in React |
| `main.js`, `ZPLPrinter/` | Desktop app in Electron |
| `desktop-server.js` | Headless mode |
| `js-client/` | JavaScript client for automated tests |

Both user interfaces take the faults and the designer from `core/`. Add a fault or a designer property there, and it appears in both.

The renderer's version is set in `package.json` and `core/package.json`. Change both, and update `licenses/labelize` if its licences changed.

## Releasing

1. Set the same version in `package.json`, `core/package.json`, `web/package.json`, `web/server/package.json`, `web/client/package.json` and `js-client/package.json`. CI checks that they match.
2. Move the "Unreleased" entries in `CHANGELOG.md` under the new version.
3. Push a tag such as `v5.1.0`. It must match the version. The Release workflow runs all checks, builds every installer and creates a draft release. If an installer fails, there is no draft: re-run the failed job.
4. Check that the macOS workflow passed on the released commit before you publish the draft. It is separate because GitHub often has no free Mac.
