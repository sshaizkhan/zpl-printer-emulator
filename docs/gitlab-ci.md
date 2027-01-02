# GitLab CI

Two templates check the ZPL files of a project, and give its tests a printer. They need a runner that uses Docker images, and send no labels anywhere.

```yaml
include:
  - remote: https://raw.githubusercontent.com/sshaizkhan/zpl-printer-emulator/v6/templates/zpl-check.yml
    inputs:
      files: labels/**/*.zpl
  - remote: https://raw.githubusercontent.com/sshaizkhan/zpl-printer-emulator/v6/templates/zpl-printer.yml

test:
  extends: .zpl-printer
  image: node:24
  script:
    - npm test # can print to zpl-printer:9100
```

If your GitLab server cannot reach GitHub, copy the files from [`templates`](../templates) into a project of your own, and include them with `local` or `project`. The inputs stay the same.

## Check files

`zpl-check.yml` adds the job `zpl-check`. Its log has each problem with its place, and a merge request shows them under Code Quality:

```text
error: labels/order.zpl:2:1: ^F0: There is no command ^F0, only ^FO with the letter O
warning: labels/order.zpl:5:1: ^GB: It does not fit on the label. Cut off: 88 dots at the right
```

[Check ZPL](api.md#check-zpl) lists what is checked. The report has the paths, lines and messages, but no images of the labels. GitLab keeps it for a week. Only the log has what was not checked, such as a barcode with a placeholder.

| Input | Default | Meaning |
|---|---|---|
| `files` | | ZPL files to check, one pattern per line. `*`, `**`, `?` and `{a,b}` work. A link counts like the file or folder that it leads to. The job fails when a pattern matches no file |
| `fail-on` | `error` | What fails the job: `error`, `warning` (errors too) or `never` |
| `width`, `height` | `4`, `6` | Size of the labels, at most 15 x 39 inches |
| `unit` | `in` | Unit of the size: `in`, `cm` or `mm` |
| `density` | `8` | Dots per mm: `6` (152 dpi), `8` (203 dpi), `12` (300 dpi) or `24` (600 dpi) |
| `image` | `ghcr.io/sshaizkhan/zpl-printer-emulator:6` | Docker image of the emulator |
| `job`, `stage` | `zpl-check`, `test` | Name and stage of the job |

For files with different label sizes, include the template once for each size, with another `job`.

## Print from tests

`zpl-printer.yml` adds the hidden job `.zpl-printer`. Each job that extends it has a printer of its own, which GitLab stops at the end of the job. Before your script runs, it waits until the printer answers.

These variables are set in the job. Your application must print to that host, not to `localhost`:

| Variable | Value |
|---|---|
| `ZPL_PRINTER_HOST` | `zpl-printer`. The port is 9100 |
| `ZPL_PRINTER_URL` | `http://zpl-printer:4000`, the address of the [HTTP API](api.md), for the [JavaScript](../js-client/README.md) and the [Python client](../python-client/README.md) |

| Input | Default | Meaning |
|---|---|---|
| `width`, `height`, `unit`, `density`, `image` | | As above |
| `timeout` | `60` | How many seconds to wait for the printer |
| `alias` | `zpl-printer` | Host name of the printer |
| `job` | `.zpl-printer` | Name of the hidden job |

The wait is in `before_script`, and needs `curl`, `wget`, `node` or `python3` in the image. A `before_script` of your job replaces it. Add it again:

```yaml
test:
  extends: .zpl-printer
  before_script:
    - !reference [.zpl-printer, before_script]
    - npm ci
```

The other variables of your job, such as `MODEL`, do not change the settings of the printer. Use the [HTTP API](api.md#settings) for that.

`services` of your job replace the printer. Add it to them [by hand](docker.md#in-gitlab-ci), with its size in [variables](docker.md#environment-variables).

If the printer does not answer, set the variable `CI_DEBUG_SERVICES` to `"true"` to see its log. Do that only for a short time: it shows the logs of all services.

### Keep images of failed comparisons

The clients write the printed label and the difference beside the reference image when a comparison fails. No image is kept unless you add this to the job:

```yaml
  artifacts:
    when: on_failure
    paths:
      - test/labels
    expire_in: 1 week
```

Everybody who can see the job can download them, so only do that in tests with invented data. The job still fails.

The [webshop in Node.js](../examples/node) has a complete [`.gitlab-ci.yml`](../examples/node/.gitlab-ci.yml).

## Use a fixed version

`v6` and the image `6` are always the latest version 6. An update can change how labels are rendered. If your tests compare images, use the same complete version for the template and the image, for example of version 6.15.0, the first one with these templates:

```yaml
include:
  - remote: https://raw.githubusercontent.com/sshaizkhan/zpl-printer-emulator/v6.15.0/templates/zpl-printer.yml
    inputs:
      image: ghcr.io/sshaizkhan/zpl-printer-emulator:6.15.0
```
