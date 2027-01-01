# How the printer works inside

The printer is in `core/`. The web app, the desktop app, headless mode, the online demo and the VS Code extension all use it through `VirtualPrinter`.

```mermaid
flowchart TD
    TCP["TCP: see below"] --> Dispatcher
    HTTP["HTTP: receive()"] --> Dispatcher
    Replay["Replay: replay.js"] --> TCP
    Replay --> HTTP
    Dispatcher["Dispatcher: dispatcher.js"] --> Commands["Commands and stored files"]
    Dispatcher -->|labels, ~JA| Engine
    Sensor["Label sensor, start signal, roll"] --> Engine
    Faults["Faults and scenarios"] --> Engine
    Engine["Engine: print-engine.js"] --> Queue["Queue: print-queue.js"]
    Engine -->|one copy at a time| Copies["Printing: copy-printer.js"]
    Copies -->|label or failure| Engine
    Clock["Clock: clock.js"] --> Copies
    Engine --> Events["Events"]
    Copies --> Events
    Events --> Saved["Saved settings and labels"]
    Events --> Timeline["Diagnostics and recordings"]
```

| File | What it does |
|---|---|
| `printer.js` | `VirtualPrinter`, which everything outside of `core/` uses. It puts the parts together and passes calls on |
| `tcp-server.js` | Listens at the port, and sends the replies |
| `connection.js` | Collects what one client sends until it is silent, and drops the connection |
| `intake.js` | Takes that data through the next three files to the dispatcher, and counts what is on the way |
| `schedule.js` | Lets data wait for `tcpDelay`, in the order of arrival between all connections |
| `framing.js` | Finds where labels and commands end, with given prefixes |
| `admission.js` | Decides whether data is handled, waits for its rest, or is refused |
| `dispatcher.js` | Reads a job: runs its commands, stores its files, and gives its labels to the engine |
| `capacity.js` | Says what still fits, for `maxPendingBytes` and `maxWaitingLabels` |
| `print-engine.js` | Decides when each copy is printed |
| `print-queue.js` | The labels that wait, and the copy that is being printed |
| `label-sensor.js` | What peeling off and an applicator wait for |
| `copy-printer.js` | Renders one copy, lets it come out at the print speed, and saves it |
| `settings.js` | Checks all settings that come from outside: the HTTP API and environment variables |
| `units.js` | The size of a label in inches and dots, also for the web app |
| `compare.js` | Compares two PNG files, for the HTTP API |
| `offline.js` | Checks and prints ZPL with a new printer for each call, for the [MCP server](../mcp-server/README.md). See [the contracts of its tools](mcp-contracts.md) |
| `trace.js` | Lists the trace events, which diagnostics and recordings consist of |

## From a connection to the dispatcher

Each step has one file, and none of them knows how the others work.

```mermaid
flowchart TD
    Socket["TCP connection: tcp-server.js"] --> Connection["Stream reassembly: connection.js"]
    Connection -->|"data, at each silence"| Schedule["Ordered schedule: schedule.js"]
    Schedule -->|"when it is due"| Framing["Framing: framing.js"]
    Framing --> Admission{"Admission: admission.js"}
    Admission -->|accept| Dispatcher["Dispatcher: dispatcher.js"]
    Admission -->|wait| Rest["Incomplete rest: intake.js"]
    Rest -->|"with the next data"| Framing
    Admission -->|refuse| Refusal["Connection reset and error"]
    Dispatcher --> State["Prefixes, and the room in the queue"]
    State --> Framing
    State --> Admission
    Connection -.->|"what has arrived, and drops"| Recording["Recording and replay"]
    Dispatcher -.->|"jobs and replies"| Recording
```

- **Data waits as it is, and is only read when it is its turn.** Then everything before it is handled, so the prefixes and the room are those that count. Nothing about its meaning is stored before, because an earlier job can still change it.
- On an open connection, `connection.js` passes data to framing every half second while the client keeps sending. A possible Base64 job needs to stay whole. Once any piece rules out Base64, that decision holds until the next silence, even across several passes.
- **When it arrives, only its amount is limited.** What is on the way can have as much room as the printer, and 1024 bytes more, because it can be commands. Whether it fits into the printer is decided when it is due.
- **What is incomplete waits for its end, also if it does not fit.** Only then it is known whether it prints: `^IS` with `N` comes last. Meanwhile it takes no room from others.
- **A label can be larger than what was sent**, because `^XF` adds a stored format. So the dispatcher gets such a label without what follows, and tells when it does not fit.
- **Data is only read once, however many labels it has.** `Reading` in `framing.js` splits it into parts, and admission takes one or more of them at a time. It stops at a format that changes the prefixes, because what follows can only be read after it.
- **Binary images become hexadecimal ones when data is read**, in `prefixes.js`. Nothing behind that has to know them.
- An HTTP `POST` (`http-post.js`) and downloads such as `~DG` (`downloads.js`) wait for their full length. Admission passes one complete request at a time to `tcp-server.js`. The dispatcher checks the labels in its decoded body, so HTTP framing uses only the input allowance. A byte refusal ends that body with a 507 response and leaves the next request intact.
- **The end of the input is an entry in the schedule too.** So it is also delayed, and what arrives after it does not complete what was sent before.
- **While data is handled, only what came before it counts.** What has arrived meanwhile changes nothing.

## One copy of a label

Only the engine changes the queue, the copy that is being printed, the label sensor and the roll.

```mermaid
stateDiagram-v2
    [*] --> Refused: does not fit
    [*] --> Waiting: fits
    Waiting --> Next: the copies before it are over
    state Next {
        Ready
        Held: Held by a fault or the end of the roll
        Removal: Awaiting removal of the label before it
        Signal: Awaiting a start signal
    }
    Next --> Printing: when ready
    Printing --> Printed: label comes out
    Printing --> Failed: cannot be rendered
    Waiting --> Cancelled: ~JA
    Next --> Cancelled: ~JA
    Printed --> [*]
    Failed --> [*]
    Refused --> [*]
    Cancelled --> [*]
```

- `PrintEngine.state` tells where the next copy is. It is worked out from the settings and the sensor each time, so it cannot contradict them. After a change, call `update()` of the printer.
- **At the end of the program**, `finish()` waits for the copy that is being printed, and has the others saved.
- **Only one copy is printed at a time.** Nothing stops it any more. A fault, `~JA` or a start signal during that time is about the copies after it.
- **A presented label is already printed.** It has used paper and counts as printed. The next copy waits until somebody takes it.
- **A copy that cannot be rendered is over.** It uses no paper, and nobody has to take it.
- **Each label keeps its print mode**, as it keeps its size and speed. What other labels set later, or a refused one, does not change what it waits for.
- **A copy counts once it is out.** Then `copy-printer.js` takes its time, the odometer goes on, and the `label` event follows. A copy that cannot be rendered never gets there.
- **The copies of a label are only counted.** A label with `^PQ100000` is one entry in the queue.

## When you change it

- Something new that holds labels belongs in `state` and `heldBy` of the engine. Something new that a user can do to the printer is a method of the engine that ends with `run()`, and a trace event that `replay.js` repeats.
- Something new about data over TCP belongs in one of the files above. If it depends on the state of the printer, it belongs behind the schedule.
- What a printer must remember in the middle of a copy belongs in `snapshot` of `VirtualPrinter`. A recording starts with it, and a replay goes on from there.
- Test it with `ManualClock`, so that the test does not depend on how fast the computer is. `core/test/print-engine.test.js` has the states, and one session that must be the same over HTTP, TCP and in a replay.
