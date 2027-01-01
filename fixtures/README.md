# Fixtures

Labels with known results, for work on the printer, for tests of a client, and to compare with a real printer. [`manifest.json`](manifest.json) lists them. Most use the labels of [`examples/`](../examples) and [`core/test/labels`](../core/test/labels), and [`labels/`](labels) has the others.

[`tools.json`](tools.json) has the labels for the [tools of the MCP server](../docs/mcp-contracts.md#fixtures), and [`compare.json`](compare.json) has small reference images with the result of comparing a label with them. The tests of the HTTP API and of the MCP server both use the second one, so that they agree.

## Run them

This prints each case with a new printer in the same process, so nothing has to be started. It needs Node.js 18 or later:

```bash
npm ci --prefix core
```

```bash
node fixtures/run.mjs
```

`--list` shows the cases. Name some to run only these, and write the results to a file:

```bash
node fixtures/run.mjs gs1-pallet line-over-barcode --json report.json
```

A failed case shows what came out and what was expected. A label that looks different, or has no reference image, is saved beside the reference as `*.actual.png`. The exit code is 1.

A barcode of a kind that the reader does not know is `unsupported` in the results. Its data in the ZPL is checked, but nobody has read its bars.

## What a case has

Paths start at the main folder of the repository. Texts such as `{{sscc}}` stand for the values of the case, in the files and in what is expected.

| Key | Meaning |
|---|---|
| `id` | Does not change, so that reports can be compared |
| `proves` | What is right when the case passes |
| `reason` | Why something goes wrong, for a case in which it should |
| `zpl`, `setup` | The file of the label, and those that the printer gets before it |
| `printer` | [Settings](../docs/api.md#settings) that differ from the usual ones, also faults |
| `values` | What the application fills in |
| `query` | A command that is sent after the label, for `reply` |
| `baseline` | Where the expected results come from |
| `limitations` | What the case does not prove |

`expected` has these. Whatever is left out must not happen:

| Key | Meaning |
|---|---|
| `problems` | What the [check](../docs/api.md#check-zpl) finds before printing |
| `errors` | What the printer could not print |
| `held` | How many labels wait, and for which faults. Then the faults are cleared, and the labels must come out |
| `reply` | The answer to `query` |
| `labels` | One entry for each label that is printed |

For each label, three things are compared separately, because each can be right while another is wrong:

- **`reference`** is an image of how it must look.
- **`data`** of a barcode is what the application put in the ZPL.
- **`decoded`** is what [ZXing](https://github.com/zxing-cpp/zxing-cpp) reads from the image. It is `null` when it must not be readable, and `unsupported` when ZXing does not know this kind.

`texts` must be in the ZPL, which does not prove that they are on the label: see `letters-not-in-font`.

`format` at the top is the version of this layout. It increases when other programs that read the file must change. The cases themselves have the version of the emulator, so use the tag of a release to get the same ones again.

## Labels for the MCP tools

[`tools.json`](tools.json) has labels with what the check finds, where it finds it, and what is read from the image. `core/test/offline.test.js` runs them. See [the contracts of the tools](../docs/mcp-contracts.md).

## Add or change a case

- **Only invented data.** No names, addresses, order numbers or tracking numbers from production, also not shortened or slightly changed, and no logos or layouts of others. Use `example.com`, and the GS1 prefixes of the cases that are there. You must be allowed to publish what you add under the [licence](../LICENSE) of this project.
- **Use a label that exists** if it can show the same, and other values for it.
- **Add a control.** A case in which something goes wrong needs one beside it that differs in only one thing and passes.
- **Take the expected data from the values or a standard**, not from what the emulator printed. Say in `baseline` where it comes from.
- **Look at each new image** before you commit it. This writes those that are missing or differ, also in `examples/` and `core/test`:

  ```bash
  UPDATE_LABELS=1 node fixtures/run.mjs
  ```

- **Explain each change** of an image, of `decoded` or of another expected result in the pull request: what was wrong before, or what the printer does differently now. A failed case is not a reason.
