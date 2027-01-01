# Use the MCP server with an agent

The [MCP server](../mcp-server/README.md) lets an agent such as Claude Code, Codex, or the one in VS Code or Cursor check and correct ZPL labels with this emulator. It runs on your machine, and needs no web app, printer, account or internet.

**It makes new labels right more often, and faster, but does not always save tokens.** In the last of some [small trials](../benchmark/README.md#trials), `claude-opus-5-6` wrote six jobs of four to six labels from a description, three times each, on 2027-01-01. With the server, all 18 runs were right, and 12 without it. It was 22% faster, and 8% cheaper at the prices of the API, but used 2.1 times the tokens. The tools were changed after that, and this is not measured yet. To correct a label that exists, it was faster but used more tokens. The emulator graded the labels, which is no proof about a real printer. The server gives an answer that does not come from the model: where a label is cut off, and whether a barcode can be read from its image.

- [Build it](#build-it)
- [Add it to your client](#add-it-to-your-client)
- [Try it](#try-it)
- [When it does not work](#when-it-does-not-work)
- [What the client and the model see](#what-the-client-and-the-model-see)
- [Once it is published](#once-it-is-published)

## Build it

It is not on npm yet. Building it needs Git and Node.js 20 or later:

```bash
git clone https://github.com/sshaizkhan/zpl-printer-emulator.git && cd zpl-printer-emulator
```

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm run build)
```

To stay with one version, check out its tag before building, such as `git checkout v6.18.0`. The first one with the server is 6.18.0.

This asks the server about two labels, as an agent would, and needs no client:

```bash
node examples/mcp/demo.mjs node mcp-server/dist/index.js
```

It ends with "The demo works".

## Add it to your client

Put the real path of your copy in place of `/path/to/zpl-printer-emulator`. It has to be a complete path, because a client can start the server from any folder. On Windows, write it with `/` too, such as `C:/Users/you/zpl-printer-emulator`.

| Client | How it was tested |
|---|---|
| Claude Code | Version 2.1.358 on Linux has added the server, connected to it and removed it. The [benchmark](../benchmark/README.md) has used it with a model on macOS |
| Codex CLI | Version 0.180.0 on Linux has written, listed and removed the configuration. It did not start the server |
| VS Code, Cursor | Not tested in the application. CI starts the server with exactly the configurations below |

### Claude Code

```bash
claude mcp add zpl-printer -- node /path/to/zpl-printer-emulator/mcp-server/dist/index.js
```

This adds it for you, in the current project. With `--scope user` before the name, it is there in all your projects. `--scope project` writes it to `.mcp.json`, which you can share, and Claude Code then asks each person once before it starts the server.

- **Is it there?** `claude mcp get zpl-printer` shows "Connected". In a session, `/mcp` shows its tools.
- **Remove it:** `claude mcp remove zpl-printer`

### Codex

```bash
codex mcp add zpl-printer -- node /path/to/zpl-printer-emulator/mcp-server/dist/index.js
```

This writes to `~/.codex/config.toml`, where you can add it by hand too:

```toml
[mcp_servers.zpl-printer]
command = "node"
args = ["/path/to/zpl-printer-emulator/mcp-server/dist/index.js"]
```

- **Is it there?** `codex mcp list` shows the configuration. It does not start the server.
- **Remove it:** `codex mcp remove zpl-printer`

### VS Code

In `.vscode/mcp.json` of your project. The name at the top is `servers`, unlike in other clients:

```json
{
  "servers": {
    "zpl-printer": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/zpl-printer-emulator/mcp-server/dist/index.js"]
    }
  }
}
```

- **Is it there?** Run **MCP: List Servers** from the Command Palette. **Show Output** there has its error output.
- **Remove it:** delete it from the file.

### Cursor

In `.cursor/mcp.json` of your project, or in `~/.cursor/mcp.json` for all projects:

```json
{
  "mcpServers": {
    "zpl-printer": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/zpl-printer-emulator/mcp-server/dist/index.js"]
    }
  }
}
```

- **Is it there?** Look for it among the MCP servers in the settings. The Output panel has "MCP Logs".
- **Remove it:** delete it from the file.

### More tools

The server has two tools: `fix_label` checks and corrects a label file, and `write_labels` writes new labels from a [short layout](layout.md). [Six more](../mcp-server/README.md) that only check, draw, scan and compare, [virtual printers](../mcp-server/README.md#virtual-printers) and [tools for templates](../mcp-server/README.md#templates-and-fields) have to be turned on, because an agent pays for each tool with tokens in every request. Set a variable for that:

```bash
claude mcp add zpl-printer --env ZPL_MCP_ALL_TOOLS=true -- node /path/to/zpl-printer-emulator/mcp-server/dist/index.js
```

Codex has `--env` too. In a JSON file, add `"env": { "ZPL_MCP_ALL_TOOLS": "true" }` beside `args`. `ZPL_MCP_PRINTERS` and `ZPL_MCP_EDITING` turn on the others.

### Update it

Get the new version, build it again, and restart the client:

```bash
git checkout master && git pull && (cd core && npm ci) && (cd mcp-server && npm ci && npm run build)
```

The [changelog](../CHANGELOG.md) tells what has changed. An update can [change how labels are drawn](versions.md).

## Try it

[`examples/mcp/labels/before.zpl`](../examples/mcp/labels/before.zpl) is an invented shipping label. Its barcode starts too far to the right, so a part of it is cut off. Copy the file into your project, and give your agent this prompt:

> Correct before.zpl with the zpl-printer tools, and tell me what you changed.

`fix_label` moves the barcode from `^FO560,280` to `^FO337,280`, saves the file, and returns the verdict `clean`: all checks ran and found no mistake, and the barcode was read from the image. It also returns the label, because the agent still has to look for mistakes that no check knows.

With [all tools](#more-tools), an agent can also prove that the barcode has the right data. What they say about the file before, and about [a corrected label](../examples/mcp/labels/after.zpl):

| | `before.zpl` | `after.zpl` |
|---|---|---|
| `validate_label` | `warnings`: line 6, "It does not fit on the label", with the ID `cut_off` | `clean` |
| `scan_barcodes` with the data `0012345678` | `failed`, the barcode is `unreadable` | `matched` |

In `after.zpl`, the barcode is at `^FO120,280`, another place that fits. These answers are always the same, but the words and steps of a model are not.

To run the same checks without a model, use [the demo](#build-it). Its exit code is 0 if all answers are as in the table.

**What this proves:** the emulator draws the whole barcode, and the software ZXing reads the right data from that image. **What it does not prove:** that a printer prints it the same way, or that a scanner reads it on paper. That also depends on the printer, its settings, the paper and the scanner. Fonts are [substitutes](../README.md#limitations).

## When it does not work

Run the demo first. If it works, the server is fine, and the configuration of the client is not.

| What you see | What to do |
|---|---|
| The client does not connect, or "Connection closed" | Start the command of your configuration in a terminal. It must wait without printing anything. End it with Ctrl+C |
| `Cannot find module …/dist/index.js` | The path is wrong, or the server was not built |
| `node` is not found | The client does not know the folder of Node.js, which happens with version managers. Use the complete path that `which node` prints, or `where node` on Windows |
| A syntax error, or an error about the version | `node --version` must be 20 or later |
| `internal_error` for every label, and `openSync` in the error output | A `.wasm` file is missing in `mcp-server/dist`. Build it again. If you copy the server, copy the whole folder |
| `… must be a whole number between …` | A `ZPL_MCP_` variable has a wrong value, see [Limits](../mcp-server/README.md#limits) |
| `limit_exceeded` or `timeout` | The label is too large. The message tells which limit, and [this table](../mcp-server/README.md#limits) how to change it |
| The agent does not use the tools | Name them in the prompt, as above |

## What the client and the model see

- **The server sends nothing anywhere.** It talks only to the client that has started it. It only reads and changes the label files that the agent names, in the folder where the client has started it.
- **The client sends your labels to its model.** The ZPL that the agent passes to a tool, and the findings, barcode data and images that come back, become part of the conversation. Names and addresses on a label then go to the provider of the model, under its terms. Use invented data if they must not.
- **A label can contain instructions.** Text on it is data, but a model can take it for a request. Keep the approval of commands turned on in the client for labels that you do not trust.

## Once it is published

Nothing in this section works yet. The package will be `zpl-printer-mcp` on npm, and no copy of the repository will be needed. The configurations stay the same, with another command:

```bash
claude mcp add zpl-printer -- npx -y zpl-printer-mcp@6.18.0
```

A complete version stays the same until you change it. `zpl-printer-mcp@6` gets new ones.

Links that add it are ready, to be shown once the package is there:

```text
vscode:mcp/install?%7B%22name%22%3A%22zpl-printer%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22zpl-printer-mcp%406%22%5D%7D
```

```text
cursor://anysphere.cursor-deeplink/mcp/install?name=zpl-printer&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInpwbC1wcmludGVyLW1jcEA2Il19
```

The [MCP Registry](https://registry.modelcontextprotocol.io) will have it as `io.github.sshaizkhan/zpl-printer-emulator`. This looks it up, and answers "Server not found" until then:

```bash
curl -s https://registry.modelcontextprotocol.io/v0.1/servers/io.github.sshaizkhan%2Fzpl-printer-emulator/versions/latest
```

Other lists, such as those of GitHub, Cursor or communities, have rules of their own. Being in the registry does not mean that they include it.
