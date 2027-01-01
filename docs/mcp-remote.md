# Decision: remote access to the MCP server

**Status:** decided on 2027-01-01 for [#394](https://github.com/sshaizkhan/zpl-printer-emulator/issues/394). This page is a design. Nothing of it is built, and the server opens no port for MCP.

**Decision: no-go for now.** [The MCP server](../mcp-server/README.md) stays local and talks over stdio. A shared server would need accounts, a proxy and an operator, and nobody has asked for one yet. If [the conditions](#when-to-look-at-this-again) are met, a team should run its own server with one process for each user. A hosted service for everybody is not planned.

A remote coding agent does not need any of this if it can start programs: the server can run in the same container as the agent, over stdio.

## The options

| | Local, stdio (today) | Private server of a team | Hosted for everybody |
|---|---|---|---|
| Who can call it | The program that has started it | Users with a token of the team | Anybody with an account |
| Who sees the labels | Only this computer | The operator, who is in the same company | A third party |
| Separation between users | One process for each client | Must be built | Must be built, and withstand attackers |
| Login | None needed | The identity provider of the team | Accounts, sign-up, abuse and support |
| Cost | None | A machine, updates, monitoring and a contact | The same for strangers, all the time |
| An application can print to a printer over TCP | Yes, on the same computer | No, see [below](#what-stays-out-of-reach) | No |
| **Verdict** | **Keep** | Possible later | No |

## What today's server takes for granted

It was written for one client. These things are fine over stdio, and would not be between users who must not see each other:

| Today | Problem with several users |
|---|---|
| A `printerId` counts for the whole process. Who sends it is not checked | Anybody who learns an ID owns the printer |
| IDs of printers and recordings have 72 random bits | The [guidance on handles without a login](https://modelcontextprotocol.io/seps/2567-sessionless-mcp) asks for at least 128 |
| The tools without a printer run one call at a time, in one thread | One user can keep the others waiting |
| The limits for calls and printers count for the process | One user can use up all of them |
| With too much memory, all printers are removed | One user can delete the printers of the others |
| A wrong ID tells whether the printer was deleted, has expired or never existed | It tells others something about a printer that is not theirs |
| If the process ends, everything is gone | So are the printers of everybody |

So the separation must be a process, not a check in each tool.

## The design for a private server

```mermaid
sequenceDiagram
    participant C as Client
    participant P as Proxy with TLS
    participant G as Gateway
    participant I as Identity provider
    participant W as Process of user
    C->>P: POST /mcp with a token
    P->>G: the same over the private network
    G->>G: Check host and origin
    alt not allowed
        G-->>C: 403
    end
    G->>I: Keys of the provider (cached)
    G->>G: Check signature, issuer, audience, expiry and scope
    alt no valid token
        G-->>C: 401, or 403 if only the scope is missing
    end
    G->>G: Check the quota of this user
    alt used up
        G-->>C: 429
    end
    G->>W: The call, to the process that belongs to issuer and subject
    W->>W: Find the handle in this process only
    alt foreign or expired handle
        W-->>C: not_found
    else found
        W-->>C: Result
    end
    Note over C,W: The client disconnects: the call is cancelled
    Note over G,W: No call for 15 minutes: the process ends, with all that it has
```

### Trust boundary

- **Not trusted:** everything from the client. That is the token until it is checked, all headers, ZPL, PNG files, recordings and handles.
- **Trusted:** the proxy, the gateway and the identity provider. They are run by the team.
- **Partly trusted:** the process of a user. It reads hostile input, so it has no network, no writable disk, no secrets, and limits from the operating system. The gateway does not read ZPL.

### Identity and rights

- The gateway is an OAuth resource server. It accepts a token only if the signature, the issuer, the expiry and **the audience** are right, so a token for another service does not work. It never passes the token on.
- A user is the pair of issuer and subject from the checked token. Nothing else in a call can choose the user.
- There are two scopes: `labels` for the tools without a printer, resources and prompts, and `printers` for the others. Both only count for the user's own process. There are no shared printers and no role that can see those of others.
- The password of the web app is no replacement. It is the same for everybody, so it cannot separate users.

### Sessions and handles

- Since [version 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog), MCP over HTTP has no sessions. State needs a handle that is an ordinary argument, which `printerId` is already.
- **A handle is a name and no login.** It is only looked up in the process of the user that the token names. IDs get 128 bits or more before that.
- A foreign, expired, deleted and invented ID all get the same answer.
- Older clients are refused, instead of keeping sessions for them too.
- A printer ends with `delete_printer`, after 15 minutes without a call, or with its process. The process ends after 15 minutes without a call, and also after 8 hours. When a user loses access, the next call fails, and the operator can end the process at once.

### Transport

- Only HTTPS, at the proxy. The gateway listens on a private network and refuses anything else to start with.
- [`Origin`](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) is checked on each request. One that is not in the list gets 403, and the list is empty at first. Requests without `Origin` are allowed, because clients that are no browsers send none. They still need a token. `Host` is checked too, and there is no CORS header.
- The headers that name the version, the method and the tool must agree with the body, as the specification demands. Limits that use them are only as good as this check.

### Quotas

Each user has the [limits of today](../mcp-server/README.md#limits), because they have a process of their own. The gateway and the operating system add:

| What | Limit at first | When it is reached |
|---|---|---|
| Requests of a user | 120 a minute | 429 |
| Calls of a user at the same time | 16 | 429 |
| Size of a request | 7 MiB, before it is parsed | 413 |
| Memory and processor of a process | 1.5 GiB and 1 core, by the operating system | Only this process ends |
| Processes on the machine | As many as fit in its memory | 503 for users who have none yet |

These numbers are a start and were not measured.

### Cancellation and retries

- Closing the response is a cancellation. The server handles that as it does over stdio: a drawing ends with its thread, a wait ends, and a printer that was being created is removed.
- **A lost answer is dangerous for tools that change something.** The client does not know whether its `send_zpl` was carried out. If it sends it again, a second label comes out, and `assert_print_job` blames the application. So `send_zpl`, `create_printer` and `stop_recording` need an optional key from the client, and return the first answer again for the same key. Over stdio, this can hardly happen.

### Labels, recordings and logs

- Labels can have names and addresses. They only exist in the memory of the user's process, and are gone with it. Nothing is written to disk, and swapping and memory dumps are turned off.
- **Recordings, stored formats, graphics and images** belong to the printer, and so to the process. `replay_recording` runs in the same process, without a port.
- Logs have the time, a pseudonym for the user, the tool, the duration, the number of bytes and the error code. They never have arguments, results, tokens, handles or data of labels. They are deleted after 30 days.
- The operator can still read the memory of a process. The team must accept that, or stay with stdio.

### What stays out of reach

| Part of the emulator | How it stays separate |
|---|---|
| [HTTP API](api.md) and web app, with their settings | Not in this server. They must not run in the same container, and get no route at the proxy |
| TCP ports of printers | `ZPL_MCP_PRINTER_PORTS` stays off, and the gateway refuses to start with it. `127.0.0.1` would be the server and not the user's computer, and a port has no login |
| Saving labels to a folder | There is no parameter for it. The process has no writable disk |
| Rendering with Labelary (`LABELARY_URL`) | The server never uses it, and the process has no network |
| Resources and prompts | The same fixed text for everybody, with nothing of a user |

### What it costs to run

One machine, with up to 1.5 GiB of memory for each user at the same time. Also an identity provider, certificates, updates of the emulator, Node.js and the system, monitoring, and somebody who answers when it does not work. Machines are the small part. The regular work is the reason for the decision.

## Each operation, and how it is tested

Every row also gets the tests without a token, with an expired one, with one for another audience, and with a denied origin.

| Operation | Needs | Test that it is denied | Test that it is cleaned up |
|---|---|---|---|
| `validate_label`, `render_label`, `scan_barcodes`, `inspect_label`, `get_command_reference`, `compare_labels` | `labels` | Without the scope: 403 | Disconnect while it draws: the thread ends, and the next call works |
| Resources and prompts | `labels` | An unknown URI is an error, and none reads a file | Nothing is kept |
| `create_printer` | `printers` | Above the quota, and with `port: true` | Disconnect before the answer: no printer is left |
| `get_printer_status`, `list_print_jobs`, `list_printer_events` | `printers`, own handle | Foreign handle: `not_found`, and no data | Nothing is kept |
| `send_zpl` | `printers`, own handle | Foreign handle: nothing is printed there | The same key twice: one label |
| `wait_for_label`, `assert_print_job` | `printers`, own handle | Foreign handle | Disconnect: the wait ends |
| `set_printer_fault`, `clear_printer_fault` | `printers`, own handle | Foreign handle: the other printer has no fault | Gone with the printer |
| `start_recording`, `stop_recording` | `printers`, own handle | Foreign handle: nothing is recorded | The recording is gone with the printer |
| `replay_recording` | `printers`, own handle and recording | Own printer with a foreign recording | Disconnect: the replay ends |
| `delete_printer` | `printers`, own handle | Foreign handle: the other printer stays | Its thread and memory are free |

A tool that is not in this table is refused by the gateway, so a new one needs a decision first.

## Tests that must fail safely

All run with two users, A and B, against a server on the test machine:

1. **Foreign handle:** B calls each tool with the printer and the recording of A. The answer is the same as for an invented ID, also in its length. The printer of A has not changed.
2. **Expired session:** after the time limit, A gets `not_found`, and the process and its memory are gone. A new process does not know the old ID.
3. **Denied origin:** with `Origin: https://example.com`, and with a wrong `Host`, the answer is 403 with and without a token, and no process starts.
4. **Exhaustion:** A sends labels that need too much time and memory, opens as many calls as possible, and sends too many requests. Meanwhile B gets each answer within twice the usual time, and no printer of B is gone.
5. **Tokens:** expired, for another audience, from another issuer, unsigned, and without the scope. A token that is withdrawn stops working.
6. **Disconnects:** at each moment of `create_printer`, `send_zpl` and `wait_for_label`. No thread, printer or second label is left.
7. **Leaks:** all ZPL has a marker. After the tests, it is in no log, no file and no answer to B.
8. **Separation:** from the process of a user, no connection to the network, the web app, the gateway or another process works.

## When to look at this again

All of these have to be true:

- A team asks for it, and its agents cannot start the server themselves.
- Somebody is named who runs it.
- The team has an identity provider that issues tokens for an audience of its own.
- The team accepts that the operator can see labels.
- The local server is published and stable.

It stays deferred if one is missing, if one of the tests above cannot pass, or if users must share printers, which this design does not allow.

## What would be built then

As an epic of its own, in this order, and each only after the tests of the one before:

1. In the server: longer IDs, one answer for all unknown IDs, and keys for repeated calls. This is useful over stdio too.
2. A separate package for the gateway, off by default, with origin and token checks and one process for each user.
3. The eight tests above, in CI.
4. An example of a deployment for one team, and a review by somebody who has not written it.

`mcp-server` itself gets no HTTP. Before starting, compare this page with the specification of that time. It is based on version 2026-07-28.
