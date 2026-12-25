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

Run the server tests before opening a pull request. They need no internet access:

```bash
cd web/server && npm test
```

## Desktop app (`main.js`, `ZPLPrinter/`)

```bash
yarn install
```

```bash
yarn start
```

`yarn make` builds installers for your operating system.

## Good to know

The code that receives labels exists three times: `web/server/index.js`, `ZPLPrinter/js/main.js` and `desktop-server.js`. A fix in one usually belongs in the others.

## Releasing

1. Set the same version in `package.json`, `web/package.json`, `web/server/package.json` and `web/client/package.json`. CI checks that they match.
2. Move the "Unreleased" entries in `CHANGELOG.md` under the new version.
3. Push a tag such as `v5.1.0`. CI builds the installers and creates a draft release.
