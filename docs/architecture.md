# How the printer works inside

The printer is in `core/`. The web app, the desktop app, headless mode, the online demo and the VS Code extension all use it through `VirtualPrinter`.

```mermaid
flowchart TD
    TCP["TCP: tcp-server.js"] --> Dispatcher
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
| `tcp-server.js` | Listens, cuts what a connection sends into jobs, sends replies, and simulates connection faults |
| `dispatcher.js` | Reads a job: runs its commands, stores its files, and gives its labels to the engine |
| `capacity.js` | Says what still fits, for `maxPendingBytes` and `maxWaitingLabels` |
| `print-engine.js` | Decides when each copy is printed |
| `print-queue.js` | The labels that wait, and the copy that is being printed |
| `label-sensor.js` | What peeling off and an applicator wait for |
| `copy-printer.js` | Renders one copy, lets it come out at the print speed, and saves it |
| `trace.js` | Lists the trace events, which diagnostics and recordings consist of |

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
- **Only one copy is printed at a time.** Nothing stops it any more. A fault, `~JA` or a start signal during that time is about the copies after it.
- **A presented label is already printed.** It has used paper and counts as printed. The next copy waits until somebody takes it.
- **A copy that cannot be rendered is over.** It uses no paper, and nobody has to take it.
- **Each label keeps its print mode**, as it keeps its size and speed. What other labels set later, or a refused one, does not change what it waits for.
- **A copy counts once it is out.** Then `copy-printer.js` takes its time, the odometer goes on, and the `label` event follows. A copy that cannot be rendered never gets there.
- **The copies of a label are only counted.** A label with `^PQ100000` is one entry in the queue.

## When you change it

- Something new that holds labels belongs in `state` and `heldBy` of the engine. Something new that a user can do to the printer is a method of the engine that ends with `run()`, and a trace event that `replay.js` repeats.
- What a printer must remember in the middle of a copy belongs in `snapshot` of `VirtualPrinter`. A recording starts with it, and a replay goes on from there.
- Test it with `ManualClock`, so that the test does not depend on how fast the computer is. `core/test/print-engine.test.js` has the states, and one session that must be the same over HTTP, TCP and in a replay.
