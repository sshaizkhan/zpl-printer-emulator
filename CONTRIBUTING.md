# Contributing

Bug reports and pull requests are welcome. For a rendering or printing bug, include the ZPL you sent.

Every pull request needs an issue. File it first, and put `Closes #123` with its number in the description of the pull request. Fill in the rest of [the template](.github/pull_request_template.md) too, and tick every item of its checklist. The check `validate-pr` fails otherwise.

If you have a Zebra printer, [compare it with the emulator](docs/printer-comparison.md). This needs no programming.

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

So is the Python client:

```bash
python -m unittest discover -s python-client/test
```

The tests of its pytest plugin are skipped unless you `pip install pytest pytest-xdist pytest-timeout`.

And the Java client, which needs Java 17 and Maven. Its tests with Testcontainers only run with Docker and `ZPL_PRINTER_IMAGE`, the web image to test:

```bash
cd java-client && mvn test
```

```bash
docker build -t zpl-printer-web . && cd java-client && ZPL_PRINTER_IMAGE=zpl-printer-web mvn test -Dtest=ZplPrinterContainerTest
```

And the .NET client, which needs the .NET SDK 10 and the runtime of .NET 8:

```bash
dotnet test dotnet-client/test
```

The GitHub Action needs the first two above as well:

```bash
node --test action/test/action.test.js
```

The templates for GitLab CI run in [gitlab-ci-local](https://github.com/firecow/gitlab-ci-local), which needs Docker and rsync:

```bash
docker build -t zpl-printer-web . && node scripts/smoke-gitlab.js zpl-printer-web
```

This is not GitLab itself. To try a branch there, include its templates from `raw.githubusercontent.com` in a project on GitLab. The published image has `action/gitlab.js` only after a release, so set the input `image` to one that you built and pushed.

The label designer and the rest of the web interface are tested in a browser. Install one once, and build the web client after each change of it:

```bash
cd browser-tests && npm ci && npx playwright install chromium
```

```bash
npm run build --prefix web/client && cd browser-tests && npm test -- --project=chromium
```

CI also runs these in Firefox and WebKit, the engine of Safari.

`core/test/labels` has labels with an image of how they must look. If a change is meant to change them, write the images anew, and look at them before you commit:

```bash
cd core && UPDATE_LABELS=1 node --test test/labels.test.js
```

`fixtures/` has labels with known results: how they look, what their barcodes hold, and what a scanner reads. Its [README](fixtures/README.md) tells how to add one. This runs them:

```bash
node fixtures/run.mjs && node --test fixtures/run.test.mjs
```

[`benchmark/`](benchmark/README.md) compares an agent that has the MCP server with one that does not. This tests its grader and its report, without a model:

```bash
node --test benchmark/benchmark.test.mjs
```

This grades the solutions of all jobs, which takes a few minutes:

```bash
node --test benchmark/solutions.test.mjs
```

This tests its run with a script in place of Claude Code, and the size of the tools of the MCP server. It needs the server:

```bash
(cd mcp-server && npm ci && npm run build) && (cd benchmark && npm ci) && node --test benchmark/run.test.mjs
```

### Coverage

This runs all tests above except the Python and .NET ones, in about a minute, and shows how much of the code they run. `coverage/index.html` marks the lines and branches that no test runs. CI fails below the minimum in `browser-tests/coverage.mjs`.

```bash
cd browser-tests && npm run coverage
```

For the Python client, use [coverage.py](https://coverage.readthedocs.io):

```bash
cd python-client && coverage run --branch --source zpl_printer_client -m unittest discover -s test && coverage report -m
```

## Online demo

The [online demo](https://sshaizkhan.github.io/zpl-printer-emulator/) is the web app with the printers of `web/server` in a web worker instead of a server. `web/client/vite.demo.js` lists the files that `web/client/src/demo` replaces. Build it, and open it at the address that the second command shows:

```bash
cd web/client && npm run build:demo
```

```bash
cd web/client && npm run preview:demo
```

This checks that it prints and answers. It needs Playwright (`npm install --no-save playwright`):

```bash
node scripts/smoke-demo.js
```

After a merge into `master`, the Online demo workflow publishes it. This needs "GitHub Actions" as the source in the repository's settings under Pages; without it, the workflow only builds the demo.

## Publishing the clients

Every release publishes `js-client` on npm and `python-client` on PyPI, with the version of the emulator. No token is needed: both sites trust the workflow `release.yaml` of this repository, which has to be set there once under "Trusted publisher". The repository variables `PUBLISH_NPM` and `PUBLISH_PYPI` turn it on with the value `true`.

`dotnet-client` is published on NuGet as `ZplPrinterClient` in the same way, once this is set up:

1. Sign in on [nuget.org](https://www.nuget.org). The account that publishes the first version owns the package.
2. Under "Trusted Publishing" of the account, add a policy: repository owner `sshaizkhan`, repository `zpl-printer-emulator`, workflow file `release.yaml`, no environment. It must allow new packages, not only new versions.
3. Set the repository variable `NUGET_USER` to the name of the nuget.org profile, not its email address, and `PUBLISH_NUGET` to `true`. The next release publishes it.
4. Tell in `README.md` and `dotnet-client/README.md` that `dotnet add package ZplPrinterClient` installs it.

### Java client on Maven Central

`java-client` is published there once the repository variable `PUBLISH_MAVEN` is `true`. Maven Central does not trust workflows, so this has to be set up first:

1. Log in to [central.sonatype.com](https://central.sonatype.com) with the GitHub account `sshaizkhan`. This gives you the namespace `io.github.sshaizkhan`; check under "Namespaces" that it is verified.
2. Generate a user token there, and save its two parts as the repository secrets `MAVEN_USERNAME` and `MAVEN_PASSWORD`.
3. Make a key with `gpg --gen-key`, and publish it with `gpg --keyserver keyserver.ubuntu.com --send-keys <key ID>`.
4. Save the output of `gpg --armor --export-secret-keys <key ID>` as the secret `MAVEN_GPG_KEY`, and its passphrase as `MAVEN_GPG_PASSPHRASE`.
5. Tell in `README.md` and `java-client/README.md` that it is `io.github.sshaizkhan:zpl-printer-client` on Maven Central.

A published version cannot be changed or deleted. This builds the same files without signing or publishing them:

```bash
cd java-client && mvn verify -Prelease -Dgpg.skip -DskipTests
```

## VS Code extension (`vscode/`)

It has its own packages, and bundles the printer of `core/`:

```bash
(cd core && npm ci) && (cd vscode && npm ci && npm run package)
```

This writes `vscode/dist/zpl-printer.vsix`. The first command tests the bundle, and the second one runs the extension in VS Code, which it downloads:

```bash
cd vscode && npm test && npm run test:vscode
```

To try a change by hand, build it with `npm run build`, and open VS Code with it:

```bash
code --extensionDevelopmentPath="$PWD/vscode" examples/node/labels
```

Every release has the `.vsix` file. It is also published on the Visual Studio Marketplace and on Open VSX. Both are used while they trust the workflow `release.yaml` of this repository, and the repository variables `PUBLISH_VSCODE` and `PUBLISH_OPEN_VSX` are `true`. No token is needed. The trust is set there under "Trusted publishing" of the publisher, and under "Trusted publishers" of the user settings. Open VSX accepts that only after the first version, which is uploaded by hand on its website, and only from a verified owner of the namespace, see [its documentation](https://github.com/eclipse-openvsx/openvsx/wiki/Trusted-Publishing).

## MCP server (`mcp-server/`)

It has its own packages, and bundles the printer of `core/` into `mcp-server/dist`:

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm run build && npm test)
```

The tests start the bundle as a client does. They also build one with the tools of `test/tools.mjs`, to reach each limit. `test/install.test.mjs` packs the npm package, installs it outside of the repository without a registry, and corrects a broken label with it while the network is refused. This runs only that test:

```bash
cd mcp-server && node --test test/install.test.mjs
```

This builds its Docker image from the packed package, and compares the answers of both:

```bash
(cd mcp-server && npm pack) && docker build --build-arg VERSION="$(node -p "require('./mcp-server/package.json').version")" -t zpl-printer-mcp mcp-server && node scripts/smoke-mcp.mjs zpl-printer-mcp mcp-server/dist/index.js
```

The tools of `ZPL_MCP_EDITING=true` are in `src/editing`. The tools for virtual printers are in `src/printers`, and `test/session.test.mjs` runs them without a server, with a clock that the test moves.

### Publishing it

Every release packs the server, installs that package, and tells on the page of the run what it would publish. Nothing is published until you turn it on. Each channel has a repository variable of its own, which has to be `true`:

| Variable | Where | What it needs |
|---|---|---|
| `PUBLISH_MCP_NPM` | `zpl-printer-mcp` on npm | The first version by hand, and then the trust of npm |
| `PUBLISH_MCP_REGISTRY` | `io.github.sshaizkhan/zpl-printer-emulator` in the [MCP Registry](https://registry.modelcontextprotocol.io) | The same version on npm |
| `PUBLISH_MCP_DOCKER` | `ghcr.io/sshaizkhan/zpl-printer-emulator:mcp` | Nothing else |

npm only trusts a workflow for a package that exists, so the first version is published by hand. Nobody has the name until then:

1. Check out the tag of the last release, and build the package: `(cd core && npm ci) && (cd mcp-server && npm ci && npm pack)`.
2. Run `npm login`, and then `npm publish` with the path of the file, such as `./mcp-server/zpl-printer-mcp-6.18.0.tgz`.
3. In the settings of the package on npm, add a trusted publisher: GitHub Actions, user `sshaizkhan`, repository `zpl-printer-emulator`, workflow `release.yaml`, no environment. Allow `npm publish`, because npm only allows `npm stage publish` by itself. A new trust is only kept if it is used within two days, so add it shortly before a release.
4. Set `PUBLISH_MCP_NPM` to `true`. The next release publishes there. After that, set `PUBLISH_MCP_REGISTRY` too. It needs no account, because the registry trusts the workflows of `sshaizkhan` for names that begin with `io.github.sshaizkhan/`.
5. Tell in `README.md`, `mcp-server/README.md` and `docs/mcp.md` that it is published. The last one has the commands and the links for VS Code and Cursor ready, under "Once it is published". Try them first.

- **To check a release,** look at the table on the page of its run, or run the workflow **Check a release**.
- **If a job fails,** run only the failed jobs again. A version that is on npm already is not published twice: it must have the same files as this one, and then the MCP Registry goes on. If the files differ, somebody has published another build. Release the next version then.
- **A published version cannot be changed.** On npm, `npm deprecate` warns about a bad one. In the MCP Registry, `mcp-publisher status` does.
- **The manifest** is `mcp-server/server.json`. The release sets its version. This checks it, and shows what would be published:

```bash
bash scripts/install-mcp-publisher.sh /tmp && node scripts/mcp-release.mjs --registry /tmp/mcp-publisher
```

What a tool accepts and returns is in [its contract](docs/mcp-contracts.md), and `src/tools/index.mjs` tells how to add one.

## Examples

The examples of the commands are in `core/examples`, for the web app, the MCP server and the VS Code extension. This writes `docs/examples.md` and `docs/examples/` from them:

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

## Guides and accuracy page (`site/`)

They are published with the online demo. This builds everything into `web/client/demo/dist`:

```bash
(cd web/client && npm ci && npm run build:demo) && (cd site && npm ci && npm run build)
```

The guides are in `site/guides`. A code block with the language `zpl` also shows the label that it prints.

The accuracy page compares the labels of all examples, and those of `site/accuracy/variants.mjs`, with how Labelary renders them, from `site/accuracy/references`. The build fails in two cases:

- **A label has no reference**, because an example is new or has changed. This sends the new labels to Labelary:

  ```bash
  cd site && npm run references
  ```

- **A command looks different from Labelary now, or the same again,** or its barcodes hold other data. Look at it, then fix it, or change its explanation in `site/accuracy/notes.mjs`. How a label looks and what its barcodes hold are two results, because labels with different numbers can look the same.

## Desktop app (`desktop/`)

The app runs the web server on a free port that only its own window may use, and shows the web interface in it. Change the interface in `web/client`. What it can do only in the app is in `desktop/preload.js`. The port stays the same as long as it is free. If it is not, the app takes what the page keeps in `localStorage`, such as designs, along to the new port.

```bash
yarn install
```

```bash
yarn start
```

Both this and `yarn make` build the web interface first. `yarn make` builds installers for your operating system.

An AppImage is not installed, so it adds itself to the menu of the desktop at each start (`desktop/app-menu.js`). Without that entry, GNOME shows a gear instead of the icon.

With Node.js 22 or later, this checks that the packaged app starts, answers and prints, and keeps its settings on another port. Stop anything that uses port 9100 first:

```bash
yarn package && node scripts/smoke-desktop.js
```

## Good to know

| Folder | What it holds |
|---|---|
| `core/` | The printer itself: receives data, answers commands, renders and saves labels. See [how it works inside](docs/architecture.md) |
| `core/tokens.js` | Splits ZPL into its commands and fields, for the other files of `core` |
| `core/check/` | Finds mistakes in ZPL. Their IDs are in [check-findings.md](docs/check-findings.md). `commands.js` lists the commands and what their parameters accept, and `command-names.json` says what they do |
| `core/fix/` | Corrects what the check finds, if there is one obvious correction. `index.js` has one function for each kind of mistake, and `boxes.js` finds out where the fields are printed |
| `core/designer/` | The label designer without its user interface: finds the fields in ZPL (`parse.mjs`), changes them (`edit.mjs`) and lists their properties (`properties.mjs`). `settings.mjs` knows what counts for a field from commands before it, such as `^CF` and `^MU`, and `data.mjs` writes texts with `^FH` where they need it. Also images (`image.mjs`), groups (`groups.mjs`), stored formats (`slots.mjs`), tables (`csv.mjs`), links (`link.mjs`) and tidy ZPL (`format.mjs`) |
| `core/flags.json` | Every simulated fault of the printer itself, with its label, its bit in `~HQES` and whether it stops printing |
| `web/server/` | HTTP API and Socket.IO. `api.js` has all routes |
| `web/client/` | Web UI in React |
| `web/client/src/demo/` | What the online demo has in place of the server |
| `desktop/` | Desktop app in Electron, which shows the web UI |
| `desktop-server.js` | Headless mode |
| `js-client/`, `python-client/`, `java-client/`, `dotnet-client/` | JavaScript, Python, Java and .NET client for automated tests |
| `vscode/` | The VS Code extension. `src/language.mjs` knows the commands, `src/print.mjs` prints in a worker, and `media/` is the preview |
| `mcp-server/` | The MCP server. `src/server.mjs` checks each call, `src/runner.mjs` runs it in a thread that can be stopped, and each tool has a file in `src/tools/` |
| `action.yml`, `action/` | The GitHub Action. `gitlab.js` is the check for GitLab CI, which the Docker image of the web app has |
| `templates/` | The templates for GitLab CI |
| `site/` | The guides and the accuracy page |
| `fixtures/` | Labels with known results, and the program that checks them |
| `benchmark/` | Tasks, grader and report for the comparison of agents with and without the MCP server |
| `examples/` | Example projects. CI runs their tests with the action |

The web UI takes the faults and the designer from `core/`. Add a fault or a designer property there.

The packages in `web/server/package.json` are also in the main `package.json`, for the desktop app.

The version of the barcode reader, `zxing-wasm`, is set in the same two files as that of the renderer.

The renderer's version is set in `package.json` and `core/package.json`. Change both, and copy the licences from the [Labelize release](https://github.com/GoodBoy008/labelize/releases) to `licenses/labelize`. Then unpack its source and list its Rust libraries, which needs Cargo:

```bash
node scripts/renderer-licenses.js <folder of the Labelize source>
```

## Licences

Every package that is distributed must have a permissive licence, and its text must be included. After you add, update or remove a package, install the packages of the main folder, `core`, `web/server`, `web/client` and `mcp-server`, and update `licenses/THIRD_PARTY.txt`:

```bash
yarn run licenses
```

It fails for a licence that is not allowed yet. CI fails when the file is out of date.

## Releasing

Versions follow the changelog. Add each change that users notice to "Unreleased" in `CHANGELOG.md`:

| Entries | Next version |
|---|---|
| Under "Removed", or starting with `**Breaking:**` | Major, such as 7.0.0 |
| Under "Added" | Minor, such as 6.1.0 |
| Only others | Patch, such as 6.0.1 |

A merge into `master` releases nothing. The entries are collected, and released together once a day. For an urgent correction, open **Actions**, **Release**, **Run workflow** on GitHub. This releases everything that is on `master`, not only the correction. If GitHub cancels that run because another release is going on, start it again.

Everything else happens by itself. If there are entries, the Release workflow sets the next version in all packages and the changelog, in a pull request that it merges itself. Then it runs all checks, builds every installer, creates the tag and publishes the release with the entries of the changelog. The tag of the major version, such as `v6`, moves with it, because workflows use the action with it. Only then, and after the clients on npm and PyPI and the extension are published, do the badges of the README show the new version, in another such pull request. Windows apps update themselves to it.

- Without entries, there is no release that day.
- If a check or an installer fails, nothing is published: re-run the failed job. If it needs a correction, merge that. The version is then released with it, because it has no tag yet. Otherwise, the next daily run tries it again.
- A release does not wait for the macOS workflow, because GitHub often has no free Mac.
- The page of the run shows a table with each channel, such as npm or NuGet: whether it is turned on, whether its job has published the version, and whether everybody can get exactly that version. The job **Report where the version is available** fails if a channel that is turned on was left out. "Not visible yet" is no failure, because a registry can take longer. Run the workflow **Check a release** to look again. It publishes nothing.

The rules for `master` can require a pull request and signed commits, but no approval, because nobody approves these pull requests. They can require checks too: GitHub runs none for these pull requests, so `scripts/merge-changes.sh` reads which ones the branch protection requires, and sets them itself. It does not read those of rulesets. Only require checks that run on every pull request, so none of the Release workflow. "Allow GitHub Actions to create and approve pull requests" has to be on in Settings, Actions, General.
