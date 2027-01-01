# Contracts of the MCP tools for virtual printers

With `ZPL_MCP_PRINTERS=true`, [the MCP server](../mcp-server/README.md#virtual-printers) also has tools for printers that keep their state between calls. [The other contracts](mcp-contracts.md) tell about the version, `zpl`, `paper`, errors and how ZPL is read. They count here too, with these differences: `~HS` and other queries are answered, and stored formats and settings stay.

| Tool | What it does |
|---|---|
| `create_printer` | Creates a printer. Returns its `printerId`, which all others need |
| `get_printer_status` | What waits, what holds it, and the last `cursor` |
| `send_zpl` | Sends a job, and returns its replies and what became of it |
| `list_print_jobs` | The jobs, also those over TCP |
| `wait_for_label` | The next label after a cursor, with its texts and barcodes, and with its image if asked |
| `set_printer_fault`, `clear_printer_fault` | One fault at a time |
| `assert_print_job` | Checks how many labels came out, and their barcodes |
| `list_printer_events` | What happened, in its order |
| `start_recording`, `stop_recording` | Record one printer |
| `replay_recording` | Does it again with a new printer, and finds the first difference |
| `delete_printer` | Removes it with everything it has |

## Example: the paper runs out

1. `create_printer`, with `port: true` if an application should print to it. Its `endpoint` is then the address.
2. `set_printer_fault` with `paper_out`. Keep the `cursor` of the answer.
3. The application prints its label, or `send_zpl` does.
4. `assert_print_job` with `after: cursor` and `count: 0`: the label is held.
5. `clear_printer_fault` with `paper_out`.
6. `assert_print_job` with `after: cursor` and `expected: [{ "type": "code128", "data": "00340123450000010016" }]`. If the application has sent its label again meanwhile, the verdict is `failed` with `too_many`.

## Printers

`create_printer` accepts `paper`, and:

| Parameter | Default | Meaning |
|---|---|---|
| `rollLabels` | endless | Labels on the roll. When it is empty, labels wait |
| `simulateSpeed` | `false` | Printing takes as long as on a real printer |
| `port` | `false` | Opens a port at `127.0.0.1`. The server must allow it with `ZPL_MCP_PRINTER_PORTS=true` |

No other setting can be changed. A `printerId` is random, and only works in the server that has created it. Afterwards, the error `not_found` tells whether the printer was deleted, has expired or has failed. This code is only used by these tools.

The status, which several tools return, has `cursor`, `lastJob`, `waiting` (labels that are not printed yet), `heldBy`, `faults`, `labelsLeft` (`null` on an endless roll) and `full`.

## Jobs, labels and cursors

Each job has a number, from 1, and so has each label that comes out. The number of a label is its **cursor**. `after: 3` means all labels from the fourth on, so an old label is never taken for a new one. A cursor or job that the printer does not have yet is refused, because it is probably of another printer.

| `state` of a job | Meaning |
|---|---|
| `printed` | All its labels came out |
| `held` | Some wait, and something in `heldBy` stops the printer |
| `accepted` | Some are on their way. `send_zpl` waits for them for at most 5 seconds |
| `failed` | Some cannot be drawn, or were refused because the printer is full. `problems` has the reasons |
| `cancelled` | `~JA` has cancelled some |
| `nothing_to_print` | It had only commands, settings or stored files |

`copies`, `printed`, `waiting`, `failed` and `cancelled` count labels with all their copies. `refused` counts labels that are not in `copies`. `waitedFor` has everything that has held the job.

`send_zpl` returns the `reply` itself, at most 4000 characters. With a small `ZPL_MCP_MAX_RESPONSE_BYTES`, it has less of the reply, and then fewer `problems`, but always the number of the job: `replyCut` tells that the reply was longer. If there is not even room for that, it is a `limit_exceeded` and nothing was sent to the printer.

`list_print_jobs` only tells what became of it:

| `reply` | Meaning |
|---|---|
| `null` | The job asked for nothing |
| `returned` | `send_zpl` has returned it |
| `sending`, `sent`, `not_sent` | Over TCP. `sent` means that the operating system has taken it |
| `suppressed` | The fault `no_reply` was set |
| `not_connected` | The client had closed the connection |
| `ignored` | This printer does not answer the command |

`wait_for_label` has the `status` `printed`, `timeout` or `expired`. `expired` means that labels after this cursor are not kept any more. The `cursor` of the answer is the one to go on with.

## Faults

`paper_out`, `head_open`, `paused`, `ribbon_out`, `paper_jam`, `cutter_fault`, `head_too_hot`, `motor_too_hot` and `rewind_fault` hold all labels. Those that `~HQES` can report are in its reply too. `no_reply` holds nothing, but the printer answers no more over TCP.

Clearing one leaves the others. Clearing `paper_out` also loads a new roll if the old one is empty, which `heldBy` calls `roll_empty`. ZPL can also pause a printer, and end that.

## `assert_print_job`

It always waits for the whole `waitMs`, and counts then. So a duplicate that comes after the right label is found, if it comes within that time. Each label must have all barcodes of `expected`, which are compared as in [`scan_barcodes`](mcp-contracts.md#scan_barcodes). That the ZPL contains them does not count.

| `reasons` | Meaning | Verdict |
|---|---|---|
| `too_few`, `too_many` | `emitted` is not `count` | `failed` |
| `wrong_data` | A label does not have an expected barcode, or it cannot be read | `failed` |
| `still_waiting` | More labels can still come out. Not with `count: 0` | `failed` |
| `unsupported_barcode` | The reader does not know this kind of barcode | `unknown` |
| `expired` | Some labels after the cursor are not kept any more | `unknown` |

Without a reason, it is `passed`. One reason for `failed` is enough, but `too_few` does not count with `expired`. `submitted` is the number of jobs that asked for a label. If it is 2 and `emitted` is 2, the application has sent it twice. If it is 1, the label asked for two copies. A printer keeps its last 500 jobs, and a label that is kept still counts for its job after that. `submittedCut` tells that there can be more, because older jobs without such a label are gone. Labels that waited already when the cursor was taken count, because they come out after it.

## Recordings

- **Without `replayable: true`, a recording has no labels, replies or messages.** It shows what happened and when, and cannot be replayed. `replayProblem` tells so.
- **With it, it has all of them**, and stored files too. They stay in the memory of the printer, and are gone with it. Only `returnRecording: true` returns them.
- **It ends** after 10 minutes, 4 MB of data or 20000 events. `endedBy` is then `duration` or `size`, and the rest is missing. A printer keeps its last three.
- **`replay_recording`** accepts a `recordingId` with its `printerId`, or a whole `recording` of at most 10 minutes. Like all text in a call, this is limited by `ZPL_MCP_MAX_INPUT_BYTES`. It runs on a new printer without a port. [What is compared](api.md#record-and-replay) is the same as over HTTP. The `difference` has the number of the event in the recording, its job, and what was recorded and replayed. An event that was not recorded has no number and no job.
- **`jobs`** of the summary counts those of `send_zpl` and those over TCP.

`list_printer_events` needs no recording. Events are those of [Diagnostics](api.md#diagnostics), without any messages. Settings have the names of [the HTTP API](api.md), such as `zplPaperOut`.

## Limits

What a printer keeps is limited: 500 jobs, 200 labels or 32 MiB of them, and 1000 events. Older ones are forgotten, and `expired` tells when that matters. At most 1000 labels can wait, and 20 clients can be connected. A wait takes at most 50 seconds, so that it ends before the usual time limit of a client. [The other limits](../mcp-server/README.md#limits) can be changed.
