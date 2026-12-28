---
order: 1
title: Test ZPL labels in GitHub Actions
description: Check ZPL files for mistakes in every pull request, and let your tests print to a virtual Zebra printer. No hardware and no account needed.
---
A label with a mistake looks like any other text file in a pull request. Usually it is found at the printer, by the person who needs the label. The [ZPL Printer Emulator action](https://github.com/marketplace/actions/zpl-printer-emulator) finds it earlier, in two ways:

- It checks your ZPL files, and shows each mistake at its line in the pull request.
- It starts a virtual Zebra printer on port 9100, so that your tests can print and look at the result.

Nothing is sent to another service: the labels stay on the runner.

## Check ZPL files

Put this in `.github/workflows/labels.yaml`:

```yaml
name: Labels
on: [ push, pull_request ]

jobs:
  labels:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: sshaizkhan/zpl-printer-emulator@v6
        with:
          files: labels/**/*.zpl
          width: 4 # inches
          height: 2
          start: false
```

For example, this label has two mistakes. `^F0` is written with a zero, and the text at the bottom is too long for the paper:

```text
^XA
^F050,50^A0N,60^FDOrder 42^FS
^FO50,150^A0N,60^FDThis text is too long for a label of 4 inches^FS
^XZ
```

A printer would not complain about either. The action does, and the job fails because of the error. The first warning also comes from the typo, because the text has lost its position:

```text
Error: labels/order.zpl, line 2, ^F0: There is no command ^F0, only ^FO with the letter O
Warning: labels/order.zpl, line 2, ^FD: It does not fit on the label. Cut off: 1 dot at the top
Warning: labels/order.zpl, line 3, ^FD: It does not fit on the label. Cut off: more than 150 dots at the right
```

With `fail-on: warning`, warnings fail the job too. Placeholders of your own, such as `{{name}}`, are fine.

## Print from your tests

Without `start: false`, the printer keeps running for the steps that follow. Your application prints to `localhost`, port 9100, as it would to a printer in the warehouse:

```yaml
      - uses: sshaizkhan/zpl-printer-emulator@v6
        id: printer
        with:
          files: labels/**/*.zpl
      - run: npm test # can print to localhost:9100
```

A test can then ask what was printed. This waits for a label with a certain barcode, and fails if there is none:

```bash
curl -s --fail-with-body 'http://localhost:4000/api/labels/wait?barcode=00000042'
```

For JavaScript, Python and .NET there are clients that do more, such as comparing a label with a reference image. See [automated tests for label printing](../automated-label-tests/).

## Keep the labels as images

Every printed label is saved as a PNG file. Attach them to the run to look at them later:

```yaml
      - if: always()
        uses: actions/upload-artifact@v7
        with:
          name: labels
          path: ${{ steps.printer.outputs.labels }}
```

## Complete projects

There are six small projects with such a workflow, which you can copy: [Node.js](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/node), [Python](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/python), [Java](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/java), [C#](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/csharp), [PHP](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/php) and [Go](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/go). All inputs and outputs are in the [documentation of the action](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/github-action.md).

For GitLab CI, there are [templates](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/gitlab-ci.md) that do the same.
