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

## Examples

The examples of the web app are in `web/client/src/examples`. This writes `docs/examples.md` and `docs/examples/` from them:

```bash
node scripts/examples.mjs
```

After changing the steps of an example, record its video again. This needs a build of the web client, ffmpeg and Playwright (`npm install --no-save playwright`):

```bash
node scripts/examples.mjs --record host-status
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

The renderer's version is set in `package.json` and `core/package.json`. Change both, and copy the licences from the [Labelize release](https://github.com/GoodBoy008/labelize/releases) to `licenses/labelize`. Then unpack its source and list its Rust libraries, which needs Cargo:

```bash
node scripts/renderer-licenses.js <folder of the Labelize source>
```

## Licences

Every package that is distributed must have a permissive licence, and its text must be included. After you add, update or remove a package, install the packages of the main folder, `core`, `web/server` and `web/client`, and update `licenses/THIRD_PARTY.txt`:

```bash
yarn run licenses
```

It fails for a licence that is not allowed yet. CI fails when the file is out of date. Icons of the desktop app are in `ZPLPrinter/icons.svg`. Take new ones from [Lucide](https://lucide.dev), like the web app.

## Releasing

Versions follow the changelog. Add each change that users notice to "Unreleased" in `CHANGELOG.md`:

| Entries | Next version |
|---|---|
| Under "Removed", or starting with `**Breaking:**` | Major, such as 7.0.0 |
| Under "Added" | Minor, such as 6.1.0 |
| Only others | Patch, such as 6.0.1 |

1. After every merge into `master`, the Release workflow opens or updates a pull request that sets the next version in all packages and in the changelog. GitHub does not run the checks on it. They run after the merge, before anything is released.
2. Check that the macOS workflow passed on `master`. A release does not wait for it, because GitHub often has no free Mac.
3. Merge the pull request to release. The workflow runs all checks, builds every installer, creates the tag and publishes the release with the entries of the changelog. Windows apps then update themselves to it. If a check or an installer fails, nothing is published: re-run the failed job.

The workflow can only open the pull request if "Allow GitHub Actions to create and approve pull requests" is on, in Settings, Actions, General. Otherwise it shows a link to open it yourself.
