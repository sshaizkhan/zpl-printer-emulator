---
order: 4
title: The reply of a Zebra printer to ~HS, explained
description: Every value in the three lines that a Zebra printer returns for the ZPL command ~HS (Host Status), with examples for paper out, pause and head open.
---
`~HS` asks a Zebra printer for its status. It answers with three lines without names, so you have to know what stands where:

```text
030,0,0,1218,000,0,0,0,000,0,0,0
001,0,0,0,1,2,0,0,00000000,1,000
0000,0
```

Each line starts with the control character STX (hexadecimal 02), and ends with ETX (03), a carriage return and a line feed. Most programs only need five of the values: paper out, paused, labels in the buffer, head open and ribbon out.

## Line 1

| Value | Example | Meaning |
|---|---|---|
| 1 | `030` | Settings of the serial port |
| 2 | `0` | **Paper out**: 1 if there is none |
| 3 | `0` | **Paused**: 1 if the printer is paused |
| 4 | `1218` | Length of the label in dots |
| 5 | `000` | **Labels in the buffer**, which are not printed yet |
| 6 | `0` | Buffer full |
| 7 | `0` | Diagnostic mode |
| 8 | `0` | Partial format: a label has started and is not complete |
| 9 | `000` | Not used |
| 10 | `0` | Memory has lost its settings |
| 11 | `0` | Printhead too cold |
| 12 | `0` | Printhead too hot |

## Line 2

| Value | Example | Meaning |
|---|---|---|
| 1 | `001` | Settings of the paper and the sensors, as a sum of bits |
| 2 | `0` | Not used |
| 3 | `0` | **Head open**: 1 if the printhead is up |
| 4 | `0` | **Ribbon out**: 1 if there is none |
| 5 | `1` | 1 for thermal transfer, which needs a ribbon |
| 6 | `2` | Print mode, such as 2 for tear-off |
| 7 | `0` | Print width mode |
| 8 | `0` | A label waits to be taken, in peel-off mode |
| 9 | `00000000` | Labels that are left of the current job |
| 10 | `1` | Always 1 |
| 11 | `000` | Graphics stored in memory |

## Line 3

| Value | Example | Meaning |
|---|---|---|
| 1 | `0000` | Password |
| 2 | `0` | 1 if static RAM is installed |

The names come from Zebra's [ZPL Programming Guide](https://docs.zebra.com/us/en/printers/software/zpl-pg.html), which has the details for each value.

## Read it in Python

```python
import socket


def printer_status(host, port=9100):
    with socket.create_connection((host, port), timeout=5) as connection:
        connection.sendall(b"~HS")
        reply = b""
        while reply.count(b"\x03") < 3:  # each of the three lines ends with ETX
            data = connection.recv(1024)
            if not data:
                raise ConnectionError("The printer closed the connection")
            reply += data
    lines = [line.strip("\x02\x03\r\n").split(",") for line in reply.decode("ascii").splitlines()]
    return {
        "paper_out": lines[0][1] == "1",
        "paused": lines[0][2] == "1",
        "labels_waiting": int(lines[0][4]),
        "head_open": lines[1][2] == "1",
        "ribbon_out": lines[1][3] == "1",
    }
```

## Good to know

- **Read until the third ETX.** The reply can arrive in several parts.
- **Set a timeout.** Some printers do not answer `~HS` while the paper is out or the printhead is open.
- **An empty buffer is not a printed label.** Also look at the labels that are left of the job, and at the faults.
- **`~HQES` tells more**, such as a cutter fault, or a printhead that needs cleaning.

## Try each status

A real printer has to be opened to see `head open`. In [ZPL Printer Emulator](https://github.com/sshaizkhan/zpl-printer-emulator), a free virtual Zebra printer, you select the fault and send `~HS`. This works in the [online demo](../../): choose **Faults**, then **Send ZPL**. To test your own software with it, see [how to simulate faults](../simulate-paper-out/).
