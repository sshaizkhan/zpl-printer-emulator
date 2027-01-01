# Benchmark of the MCP server

Does an agent correct a label faster and with fewer tokens when it has the MCP server? The same model gets the same tasks twice: as **baseline**, without the server and without a word about the emulator, and as **mcp**, with the server connected.

**There are no results yet.** A real comparison costs money, so a person starts it.

## Run it

It needs Node.js 20 or later, and the server:

```bash
(cd core && npm ci) && (cd mcp-server && npm ci && npm run build) && (cd benchmark && npm ci)
```

This shows a guess of the cost, and calls nothing:

```bash
node benchmark/run.mjs --runs 5
```

With `--max-cost` in dollars, it calls the model. It needs a key of the Claude API in `ANTHROPIC_API_KEY`, or a sign-in with `ant auth login`:

```bash
node benchmark/run.mjs --runs 5 --max-cost 20 --out benchmark-results
```

The folder then has `runs.json`, `report.json` and `report.md`. It stops before the next run when the others have cost `--max-cost`, so it can cost one run more. Then there is no report, because tasks are missing. `--model`, `--effort` and `--limit-seconds` set the rest.

- **Both sides** have the same model, effort, prompt and time limit, and an editor for the one file. Only the tools of the server differ.
- **The label is only in memory**, so the agent cannot find this repository or change a file.
- **The order** is random, and each round has every task once on both sides.
- **No other model takes over** when this one refuses, because that would be another comparison. Such a run has failed.

## Try the report

This grades runs that are recorded already. It calls no model, and needs Node.js 18 or later:

```bash
npm ci --prefix core
```

```bash
node benchmark/report.mjs benchmark/recorded/invented.json --json report.json
```

**The runs in `recorded/invented.json` are invented** to test the report, and the report says so at its top. Do not quote their numbers.

## Tasks

[`tasks.json`](tasks.json) has one prompt for all tasks, and these labels. All data is invented.

| Task | What is wrong |
|---|---|
| `shipping-broken` | The barcode reaches over the right edge |
| `wrong-command` | `^F0` in place of `^FO` |
| `missing-format` | The label recalls a format under another name than it is stored |
| `unreadable-barcode` | A large text is printed over the barcode |
| `correct-label` | Nothing. It must stay as it is |

The prompt does not tell which label is right, and is the same for both sides. For each task, `label` is what the agent gets, and `solution` is one right answer. `mistake` and `solution` are only for the grader and for people.

## Grading

[`grade.mjs`](grade.mjs) grades the file after the run. It does not know the side, and ignores what the agent says. A label is solved if all of this is true:

- The [check](../docs/api.md#check-zpl) finds no errors or warnings, and one label is printed.
- Exactly the expected barcodes are read from the image, with their kind and data.
- It has exactly the expected texts.
- The image is the same as that of the solution. If there is more than one good place for the corrected field, this only counts above the line `freeBelow`, in dots from the top.
- A label that was right has not been changed, except for its line ends.

**Limits:** the grader uses the emulator, and so does the server. A mistake that the emulator does not know is missed by both, and the agent with the server can see the same findings as the grader. So a solved task is no proof about a real printer. Below `freeBelow`, an added line or another font size is not noticed.

## Report

It has each run, and for each task and side the solved runs, and the median, lowest and highest value of time and tokens. These include the runs that are not solved.

**The target** for a task is a lower median of time and of tokens than the baseline, with at least as many runs solved. For this comparison only, a run that is not solved counts as slower and larger than all others, on both sides. So a fast wrong answer does not help, and the server must solve more than half of its runs. If the target is missed, the report tells why.

A file with runs has these:

| Key | Meaning |
|---|---|
| `format` | `1` |
| `source` | `measured`, or `invented` for tests |
| `model`, `date`, `emulator` | The exact model, the day, and the version of the emulator |
| `limitSeconds` | The time limit of each run |
| `runs` | All runs in the order in which they ran, which should mix tasks and sides |

Other keys, such as the settings of the model, are copied to the JSON report. Each run has these, and `run.mjs` adds its `cost` in dollars, `requests`, the `calls` of tools, and the `error` if it has failed:

| Key | Meaning |
|---|---|
| `task`, `side` | The ID of the task, and `baseline` or `mcp` |
| `end` | `answered`, `timeout` or `error`. Only `answered` can be solved |
| `seconds` | From the prompt to the last answer |
| `tokens` | What the API has reported for all requests of the run. `input` is what did not come from the cache, also if it was written to it. `cachedInput` was read from the cache. `output` is the rest. The total is the sum of the three. A request that was stopped by the time limit reports none, so those runs have used more |
| `answer` | The content of `label.zpl` after the run, or `null` if it is gone |

Every task needs the same number of runs on both sides, at least one. Otherwise there is no report, so that no task or failed run is left out.

## Limits without a model

`run.test.mjs` also checks what the server adds to every run, for all labels of [`fixtures/tools.json`](../fixtures/tools.json): the definitions of its six tools have at most 8600 characters, and each result has at most 1000 characters without its image, and takes at most 5 seconds. `compare_labels` compares each label with itself, and `get_command_reference` looks up two commands, because its text grows with each one. CI machines are slow, so the time only finds a call that hangs.
