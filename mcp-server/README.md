# ZPL Printer MCP server

An [MCP](https://modelcontextprotocol.io) server that lets an agent check, draw, scan and compare ZPL labels. It uses the printer of this emulator on your machine, and needs no web app, printer, account or internet.

**[The guide](../docs/mcp.md)** tells how to add it to Claude Code, Codex, VS Code and Cursor, with an example to try. It is not published yet, so build it from the source code.

| Tool | What it does |
|---|---|
| `fix_label` | Checks a label file, corrects what it can, checks it again, and returns it, in one call. It can also write a new label to a file and check it in the same call. It takes the edits of the agent. With all tools, it can also return the image |
| `write_labels` | Writes one or many new labels from a [short layout](../docs/layout.md) or a layout and a table, and checks them. It chooses all sizes and positions |

**These are the only tools by default**, because an agent pays for each one with tokens and time in every request. With `ZPL_MCP_ALL_TOOLS=true` in the configuration of the client, there are these too:

| Tool | What it does |
|---|---|
| `validate_label` | Finds mistakes, with the place in the ZPL and an ID that does not change |
| `render_label` | Draws a label as a PNG image |
| `scan_barcodes` | Reads the barcodes from the pixels of the label, and compares them with what you expect |
| `inspect_label` | Lists the fields of a label, with their data, position and place in the ZPL |
| `get_command_reference` | Tells what a ZPL command does, its parameters, and whether the emulator carries it out |
| `compare_labels` | Compares the pixels of a label with other ZPL or a PNG, to show that nothing else has changed |

With [`ZPL_MCP_PRINTERS=true`](#virtual-printers), there are 13 more tools for virtual printers that keep their state. With [`ZPL_MCP_EDITING=true`](#templates-and-fields), there are 4 more that fill in templates and change a field.

`fix_label` changes [label files of the project](../docs/mcp-contracts.md#fix_label), so that texts and data are printed as they were written. With the other tools, the agent changes the ZPL itself. [The contracts](../docs/mcp-contracts.md) tell what each tool accepts and returns. A barcode that can be read in the image is no proof that it can be read on paper.

## Resources and prompts

Clients that support them can also use these. The tools do not need them.

- **Resources** are `zpl://commands` and `zpl://commands/FO`, which say the same as `get_command_reference`, `zpl://profiles` with the printer profiles, and example labels such as `zpl://examples/shipping-broken`.
- **The prompt `correct_label`** tells the agent how to correct a label and prove it. `test_paper_out` does the same for a printer without paper, and needs [virtual printers](#virtual-printers).

## Build and start

It needs Node.js 20 or later:

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm run build)
```

A client starts it with this command, from any folder:

```bash
node /path/to/zpl-printer-emulator/mcp-server/dist/index.js
```

The folder `dist` has all that it needs. The client and the server talk over its input and output. It ends when its input ends, and then does not answer calls that still run.

## In Docker

Only Docker is needed to run it. The image is not published yet, and building it from the source code still needs Node.js:

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm pack)
```

```bash
docker build --build-arg VERSION=6.17.3 -t zpl-printer-mcp mcp-server
```

`VERSION` is that of `package.json`. A client starts it with this command:

```bash
docker run --rm -i --network none zpl-printer-mcp
```

It needs `-i`, and no `-t`, port, volume or network. The server in the container cannot see your files, so leave out `file` there. Then both tools return the ZPL. The container is removed when the client closes the input. CI compares its answers and images with those of the package, on Intel and ARM. Once it is published, its name is `ghcr.io/sshaizkhan/zpl-printer-emulator:mcp`.

Virtual printers work too, with `-e ZPL_MCP_PRINTERS=true`. Their ports can only be reached inside of the container.

## Virtual printers

The tools above keep nothing in memory after a call. To test how an application handles a printer, for example when the paper runs out, set `ZPL_MCP_PRINTERS=true` in the configuration of the client. The agent can then create printers, send jobs, set faults, and check that exactly one label came out. It can also record a printer and replay that. [Their contracts](../docs/mcp-printers.md) have an example.

They are off by default, because each tool costs an agent tokens in every conversation.

With `ZPL_MCP_PRINTER_PORTS=true` too, an agent can ask for a printer with a port, so that your application can print to it over TCP. The port is a free one, and only open on this computer (`127.0.0.1`). Any program on it can print there.

- **A printer only exists in memory.** It saves no files, and sends nothing to other printers. It is gone when it is deleted, when the server ends, or 15 minutes after the last call about it. Jobs over TCP do not count as calls.
- **Each has a thread of its own.** One that does not answer in time is removed, and the others go on.

## Templates and fields

With `ZPL_MCP_EDITING=true` in the configuration of the client, the server also has these. They are off by default for the same reason as the printers. [Their contracts](../docs/mcp-editing.md) tell more.

| Tool | What it does |
|---|---|
| `inspect_template` | Lists the variables of a template: placeholders such as `{{name}}`, and the numbered fields (`^FN`) of a stored format |
| `populate_template` | Returns the ZPL with the values of one label. A value cannot start a command |
| `validate_template_batch` | Checks a template with up to 100 rows of values, and tells which rows break the label |
| `patch_label_field` | Moves a field or replaces its data, and returns the new ZPL with its findings. All other ZPL stays as it is |

They save nothing: the agent gets the new ZPL, and changes the file itself.

## Tested with

CI tests it on Linux with Node.js 20 and 24, and on Windows with Node.js 22. It is not tested on macOS.

## Limits

ZPL from an agent can be wrong or expensive. A call that reaches a limit ends with an error, and the next one works as usual.

| Limit | Default | Highest | Variable |
|---|---|---|---|
| All text in the arguments of a call | 1 MiB | 16 MiB | `ZPL_MCP_MAX_INPUT_BYTES` |
| The ZPL with its stored formats filled in, and its `:Z64:` images unpacked | 16 MiB | 64 MiB | `ZPL_MCP_MAX_EXPANDED_BYTES` |
| Dots of an image | 25,000,000 | 250,000,000 | `ZPL_MCP_MAX_PIXELS` |
| The response as JSON, with its image as Base64 | 5 MiB | 64 MiB | `ZPL_MCP_MAX_RESPONSE_BYTES` |
| Memory of the whole server | 1.5 GiB | 16 GiB | `ZPL_MCP_MAX_MEMORY_BYTES` |
| Calls at the same time. Those for virtual printers are counted on their own | 16 | 100 | `ZPL_MCP_MAX_CALLS` |
| Virtual printers at the same time | 4 | 16 | `ZPL_MCP_MAX_PRINTERS` |
| Time without a call until a virtual printer is removed, in ms | 900,000 | 86,400,000 | `ZPL_MCP_PRINTER_IDLE_MS` |
| Time of a call, in ms | 20,000 | 600,000 | `ZPL_MCP_TIMEOUT_MS` |

- **To change one,** set its variable in the configuration of the client. With a value that is not valid, the server does not start, and tells why.
- **25 million dots** are enough for 4 x 17 inches at 600 dpi, or 15 x 18 inches at 300 dpi. A larger label also needs more memory and time.
- **One call runs at a time**, and the others wait, except those for virtual printers. The time of a call starts when it runs. The server looks at its memory ten times a second, so it can have more for a moment.
- **A single message** can have 6 times the text in the arguments and 1 MiB more, which is 7 MiB. After a larger one, the server ends, because it cannot tell which call to answer.
- **The code of the error** is `timeout` for the time, and `limit_exceeded` for all others.

## What it cannot do

- **Calls set nothing but the paper**, except those for [virtual printers](#virtual-printers). Only `fix_label` and `write_labels` have a parameter for a file, which must be a label in the folder where the server was started. There is none for an address, and unknown parameters are refused.
- **It cannot be used over a network.** [The decision](../docs/mcp-remote.md) tells why, and what that would need.
- **It never asks a Labelary server**, also if `LABELARY_URL` is set.
- **Its error output never has a part of a label.** When a tool fails, it only tells the name of the tool, the kind of the error and the place in the code.
