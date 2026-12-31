# ZPL Label Preview

See your Zebra ZPL II labels in VS Code while you type, and find mistakes before a printer does. **It works offline:** labels are rendered on your machine and never leave it.

![The ZPL of a shipping label with the label beside it: a mistake is underlined and corrected, and a text is added](https://raw.githubusercontent.com/sshaizkhan/zpl-printer-emulator/master/docs/images/vscode.gif)

## Install

Install it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=sshaizkhan.zpl-printer), or from [Open VSX](https://open-vsx.org/extension/sshaizkhan/zpl-printer), which VSCodium and some other editors use. To install it without either, download the `.vsix` file of the [latest release](https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest) and choose "Install from VSIX..." in the menu of the Extensions view. Such an installation does not update itself.

## What it does

- **Preview:** open a `.zpl` file and click the preview button at the top right, or press `Ctrl+K V` (`Cmd+K V` on a Mac). The label follows every change. Files with several labels, stored formats, graphics and serial numbers work too.
- **Mistakes:** unknown commands, wrong parameters, fields that are cut off and barcodes that a scanner cannot read are underlined.
- **Commands:** type `^` or `~` for a list. Point at a command to see what it does and what its parameters mean.
- **Colors, folding, snippets and formatting:** "Format Document" puts every field on a line of its own. Type `label`, `text`, `code128`, `qr` or `box` for a snippet.
- **Images:** "Save PNG" saves all labels of the file, up to 500, and tells which ones cannot be printed.

## Label size

Labels have the size of `^PW` and `^LL` in the ZPL. Without these commands, they have the size of the settings, which is 4 x 6 inches at 203 dpi at first. You can choose another size in the preview, which is remembered for that file.

| Setting                                 | Meaning                                                                     | Default  |
| --------------------------------------- | --------------------------------------------------------------------------- | -------- |
| `zplPrinter.width`, `zplPrinter.height` | Size of the labels                                                          | `4`, `6` |
| `zplPrinter.unit`                       | `in`, `cm` or `mm`                                                          | `in`     |
| `zplPrinter.density`                    | Dots per mm: `6` (152 dpi), `8` (203 dpi), `12` (300 dpi) or `24` (600 dpi) | `8`      |
| `zplPrinter.sizeFromZpl`                | Whether `^PW` and `^LL` replace the width and the height                    | `true`   |
| `zplPrinter.check`                      | Whether mistakes are shown                                                  | `true`   |

For ZPL in files with other names, add them to your settings:

```json
"files.associations": { "*.prn": "zpl" }
```

## More than a preview

The extension is part of [ZPL Printer Emulator](https://github.com/sshaizkhan/zpl-printer-emulator), a virtual Zebra printer. Use it when your software prints: it listens on port 9100, answers commands such as `~HS`, and simulates faults such as paper out. There are clients for automated tests and a GitHub Action too.

[How close the labels are to Labelary](https://sshaizkhan.github.io/zpl-printer-emulator/accuracy/) · [Report a problem](https://github.com/sshaizkhan/zpl-printer-emulator/issues) · [All commands](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/examples.md)

Free and open source, under the ISC licence. Labels are rendered by [Labelize](https://github.com/GoodBoy008/labelize), and barcodes are read by [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp). Not affiliated with Zebra Technologies. Zebra and ZPL are trademarks of their owners.
