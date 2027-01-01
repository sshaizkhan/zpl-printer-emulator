# ZPL Printer MCP server

An [MCP](https://modelcontextprotocol.io) server that lets an agent check, draw, scan and compare ZPL labels. It uses the printer of this emulator on your machine, and needs no web app, printer, account or internet.

**It is not published yet**, so build it from the source code. See [the plan](https://github.com/sshaizkhan/zpl-printer-emulator/issues/377).

| Tool | What it does |
|---|---|
| `validate_label` | Finds mistakes, with the place in the ZPL and an ID that does not change |
| `render_label` | Draws a label as a PNG image |
| `scan_barcodes` | Reads the barcodes from the pixels of the label, and compares them with what you expect |
| `inspect_label` | Lists the fields of a label, with their data, position and place in the ZPL |
| `get_command_reference` | Tells what a ZPL command does, its parameters, and whether the emulator carries it out |
| `compare_labels` | Compares the pixels of a label with other ZPL or a PNG, to show that nothing else has changed |

The agent changes the ZPL itself, and then checks it again. [The contracts](../docs/mcp-contracts.md) tell what each tool accepts and returns. A barcode that can be read in the image is no proof that it can be read on paper.

## Build and start

It needs Node.js 20 or later:

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm run build)
```

A client starts it with this command, from any folder:

```bash
node /path/to/zpl-printer-emulator/mcp-server/dist/index.js
```

The folder `dist` has all that it needs. They talk over its input and output. It ends when its input ends, and then does not answer calls that still run.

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
| Calls at the same time | 16 | 100 | `ZPL_MCP_MAX_CALLS` |
| Time of a call, in ms | 20,000 | 600,000 | `ZPL_MCP_TIMEOUT_MS` |

- **To change one,** set its variable in the configuration of the client. With a value that is not valid, the server does not start, and tells why.
- **25 million dots** are enough for 4 x 17 inches at 600 dpi, or 15 x 18 inches at 300 dpi. A larger label also needs more memory and time.
- **One call runs at a time**, and the others wait. The time of a call starts when it runs. The server looks at its memory ten times a second, so it can have more for a moment.
- **A single message** can have 6 times the text in the arguments and 1 MiB more, which is 7 MiB. After a larger one, the server ends, because it cannot tell which call to answer.
- **The code of the error** is `timeout` for the time, and `limit_exceeded` for all others.

## What it cannot do

- **Calls set nothing but the paper.** There is no parameter for a file, address, port or printer setting, and unknown parameters are refused.
- **It never asks a Labelary server**, also if `LABELARY_URL` is set.
- **Its error output never has a part of a label.** When a tool fails, it only tells the name of the tool, the kind of the error and the place in the code.
