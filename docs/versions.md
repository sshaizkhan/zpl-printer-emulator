# Choose when to update

An update can change how a label is rendered. A test that compares images can then fail although your application prints the same as before. With a complete version, this only happens when you change the version yourself.

## Set a complete version

| | Gets updates | Stays the same |
|---|---|---|
| [GitHub Action](github-action.md) | `sshaizkhan/zpl-printer-emulator@v6` | `sshaizkhan/zpl-printer-emulator@v6.14.0` |
| [Docker](docker.md) | `ghcr.io/sshaizkhan/zpl-printer-emulator:6` | `ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0` |
| Docker, headless | `ghcr.io/sshaizkhan/zpl-printer-emulator:6-headless` | `ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0-headless` |
| [JavaScript client](../js-client/README.md) | `npm install --save-dev zpl-printer-client` | `npm install --save-dev --save-exact zpl-printer-client@6.14.0` |
| [Python client](../python-client/README.md) | `pip install zpl-printer-client` | `pip install zpl-printer-client==6.14.0` |
| [VS Code extension](../vscode/README.md) | `code --install-extension sshaizkhan.zpl-printer` | `code --install-extension sshaizkhan.zpl-printer@6.14.0` |

New versions come out once a week, on Tuesday, if there are changes. Urgent corrections come out at once. The [releases](https://github.com/sshaizkhan/zpl-printer-emulator/releases) list all versions. All parts of a release have the same version.

- **Images depend on the emulator**, which is the action or the Docker image. The clients only ask it to compare. Use the same version for them, so that they fit together. A lock file such as `package-lock.json` also keeps it.
- **Use the same version on your machine as in CI.** A reference image that was made with another version can differ. `docker run` without a tag starts the latest version that it has downloaded.
- **`@v6` and `:6` are good for tests that do not compare images**, such as those that read texts and barcodes, check files or simulate faults. They get corrections without a change of yours. An update can also find more mistakes in ZPL files than before.

### Digests and commits

A tag can be moved to other content, a digest or a commit cannot. This shows the digest of an image, which is valid for Intel and ARM:

```bash
docker buildx imagetools inspect ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0
```

Write it after the version, which then only tells people what it is:

```yaml
image: ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0@sha256:860a57ddb57711e71d4fa7479cfe0c976ad68c246eecc89b00118f5b6b745261
```

This shows the commit of a version, for the action:

```bash
git ls-remote https://github.com/sshaizkhan/zpl-printer-emulator refs/tags/v6.14.0
```

```yaml
- uses: sshaizkhan/zpl-printer-emulator@d9a0da6810f949200f5b6a791e8c5f0ab6df40ee # v6.14.0
```

## What can change

| Version | Example | What can change |
|---|---|---|
| Patch | 6.13.1 to 6.13.2 | Corrections. **Labels can look different**, and replies and the check can be corrected too |
| Minor | 6.13.2 to 6.14.0 | The same, and new features |
| Major | 6.14.0 to 7.0.0 | Also what your tests and settings rely on, such as the HTTP API or the clients |

The [changelog](../CHANGELOG.md) names the commands whose labels look different, and says when reference images have to be saved again.

## Update

1. Read the changelog from your version to the new one. Note the commands that your labels use.
2. Change the version everywhere in one pull request: workflows, Compose files and clients.
3. Run the tests. For each label that looks different, open `*.diff.png` beside the reference. Is it a change from the changelog? If not, [report it](https://github.com/sshaizkhan/zpl-printer-emulator/issues/new/choose).
4. Check that the texts and barcodes still have the right data, and that the [check](api.md#check-zpl) finds nothing new. Do not change these tests to make them pass.
5. Save the images again with `UPDATE_LABELS=1`, look at them, and commit them together with the new version.

Never set `UPDATE_LABELS` in CI. Every label would pass.
