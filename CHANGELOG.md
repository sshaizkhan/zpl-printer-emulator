# Changelog

## Unreleased

### Added
- The check tells of a `^PW` that is narrower than the paper and cuts off several fields.
- MCP server: a [short layout](docs/layout.md) can have lines to write on, such as `Name ____`, and small texts with `~`. `{ 2:1` sets the widths of columns. `[ ] Text` is a square to tick, and `| ! Text |` a black cell of a table. `@sideways` as the first line turns a label. `- Text` has a small black square before it.
- MCP server: a short layout can tell sizes: `#12mm Text` for letters of 12 mm, `#max Text` for a text as large as it fits, `!25%` or `!40x40mm` for a black area, `!max` for a black column, and `[qr:20mm A1]` for a barcode. If there is no room for one, `write_labels` tells how large it is.

### Changed
- MCP server: the table for `write_labels` is part of the layout, after `@data`, in place of the parameter `data`. So each design in a file can have a table of its own.
- MCP server: labels from a short layout look better: wider barcodes, names close to their values, texts in the middle of bars and boxes, and large centred texts in bars. `_` takes less space if there is no room, so that fewer layouts are refused.
- MCP server: `write_labels` gives the labels of a table the same sizes and places. It uses the free room for larger titles, barcodes and boxes, and a black bar at the top goes to the edges. A full label gets smaller gaps in place of being refused, and a refusal tells how much room is missing. A box that only has empty values is left out.
- MCP server: `write_labels` refuses a table that is ambiguous or damaged, and tells the row: two columns with the same name, a quote that is not closed, more values than columns, or a label with nothing on it. Nothing is saved then. Before, it could print a wrong value or leave out a label.
- MCP server: the limit of 500 labels in a call of `write_labels` counts the labels, not the rows of the table.

### Fixed
- MCP server: `write_labels` printed a black bar that is higher than wide too wide, over the text beside it.
- MCP server: values below each other in `write_labels` did not stand at the same place if there is a line between their rows. Columns start at the top now.
- The check said that a large text in `^FB` does not fit in its lines, although it does, if the text is turned or at `^FT`. `fix_label` gave such a text more lines then.
- MCP server: `write_labels` left out the rows of a table in which all cells are empty, and printed the `#` of `# [ ] Text`. Lines of a title with a `<br>`, and titles beside each other, had different sizes.
- MCP server: `write_labels` puts centred texts exactly in the middle. They were a bit too far to the left.
- MCP server: `write_labels` printed some marks of a layout as text, such as the `>` of `>55` and the `!` in a cell.
- MCP server: `write_labels` refused a QR code on small labels at 600 dpi.
- MCP server: `write_labels` refuses a `gs1-128` with a value of the wrong length, such as `(17)25010(11)0ABC`, or an identifier that GS1 does not have. A scanner read other values than the text below the bars.
- MCP server: `write_labels` printed `[qr A___ B]` as text with a line, without a barcode. The data of a barcode in a layout is never divided now.
- MCP server: a table in a layout keeps the line breaks of a value in quotes, and a `===` in quotes does not start another label.
- MCP server: `write_labels` said that nothing is left to do if there was no time to check all labels. It tells which ones are not checked.
- MCP server: `write_labels` can print texts such as `constructor`. It stopped with an error.
- MCP server: a value of a table is only printed, whatever it looks like. `[qr {name}]` left out the `bare` of `bare hands`, and the value `[qr A]` became a barcode. A PDF417 keeps its `\`, and barcodes and texts keep the line breaks of a value.
- MCP server: `write_labels` tells which labels it could not check, and why, such as those that are too large. It said that their barcodes can be read.
- MCP server: `write_labels` can write 500 labels with two barcodes each in one call. It took longer than the 20 seconds of a call.
- MCP server: `fix_label` is much faster for a label with a `^PW` that cuts off many fields, and only moves fields to where the `^PW` prints them.
- MCP server: `fix_label` uses the `^PW` and `^LL` of a file when they are larger than 4 x 6 inches at 203 dpi, and tells which paper it has checked. It moved the fields of a right label for 300 dpi, and saved it.
- MCP server: `fix_label` no longer calls an empty file `clean`, and the GitHub Action and GitLab CI warn about one.
- The check finds a covered barcode also when another one is read twice, or when an image has a barcode.
- The check reads barcodes with JSON or XML, and checks their data. It took them for templates.
- `/api/check`, the GitHub Action and GitLab CI tell what was not checked, such as a barcode with a placeholder.
- The check tells what Code 128 (`^BC`) leaves out: codes that do not exist, such as the `>y` of `x->y`, what is no pair of digits in subset C, and parts of GS1 with a wrong length.
- The check finds an Interleaved 2 of 5 that is too close to the edge of the label, and a text that is cut off by `^TB`.
- Values of templates are printed as they are in a Data Matrix with an escape character, and in subset C of Code 128. `A_1B` and `12345` lost a character.
- A label with a huge `^PQ`, such as `^PQ99999999`, is printed like any other. It blocked the whole server for seconds per copy, took gigabytes of memory, and was not printed.
- VS Code: the preview tells when a printer does not print all copies of `^PQ`.
- Designer and MCP server: a value in a PDF417 keeps its backslashes. `a\b` was printed as `ab`. And `fields` in the API has the data that a scanner reads, with the line break of `\&`.
- Designer: a value for a QR code in a stored format (`^FN`) is printed as it is, also when it starts like a prefix. `MA,abc` was printed as `abc`.
- Designer: a text and a barcode with the same number of `^FN` are shown as they are printed, such as `QA,ABC-123`. Only the paper had the `QA,`.
- Designer: **Own font** does not replace a stored font whose name starts with the same 8 letters. It takes a free name, and tells when a name that you type is taken.
- Designer: **Forward** and **Backward** do not move texts whose `^FT` has no coordinates.
- Stored formats that recall each other many times no longer stop the server, or the page of the designer. 1 KB of ZPL was enough for that. A label can recall 100 formats, and up to 8 MB of them.
- A centred `^FB` was some dots too far to the left if its `\&` was written with codes of `^FH`, such as `_5C&`.
- A label was not printed if it had a text block and a `^CF` with a sign that is no font, such as `^CF*,30`.
- The reason why a MaxiCode is not printed tells that `[)>` has to follow the postal code here.

## 6.18.0

### Added
- [MCP server](docs/mcp.md): agents such as Claude Code, Codex, or those in VS Code and Cursor can check and correct a label file with the emulator in one call, offline, or write new ones from a [short layout](docs/layout.md), which takes about a fifth of the text of the same ZPL, also for a whole table of labels. It also finds texts that are printed over each other or over lines. Tools that draw, scan and compare labels, virtual printers and tools for templates can be turned on. It is not on npm yet, so build it from the source code.
- The check finds texts that cannot be seen, such as black on a black box, and names such as `HX_4D20` in a field with `^FH`, where `_4D` prints as `M`.

### Fixed
- A text in `^FB` that is about as wide as its block is divided where a printer does so, and stays in the block. It could be printed in one line that began left of the block. Lines that are centred or justified to the right only count the space after them where there is one and where it fits.

## 6.17.3

### Changed
- The VS Code extension is on [Open VSX](https://open-vsx.org/extension/sshaizkhan/zpl-printer) too, for VSCodium and other editors that do not use the Visual Studio Marketplace.

## 6.17.2

### Fixed
- A printer on a busy TCP connection handles complete labels and replies after half a second even when the next field arrives a few letters at a time.
- An HTTP `POST` to the printer port only needs room in the queue for its labels. Headers and chunk sizes could cause a connection reset. A label that exceeds the byte limit now gets a 507 response. Its `refused` also counts the labels after it, which are not printed either.

## 6.17.1

### Changed
- The roll of labels beside the printer is as thick as the labels on it: each has the same paper thickness, so 20 labels are only a few layers. Before, every full roll had the same size.

### Fixed
- A QR code (`^BQ`) keeps every `|` in its data. They were left out, so `WIFI:S:My|Net;;` was read as another network. Such a code can be a little larger than on a printer when most of its data is digits or capital letters.
- Designer: values of variables, tables and format fields with a `>` are printed as they are in Code 128, those with a `\` in a text box, and those with a `<` in a `^TB`. `A>B` was read as `A`, and `AC\DC` was printed as `ACDC`. A text keeps its backslashes when it is put into a text box.
- Text blocks in font 0 stay in their width in small sizes, also with several spaces or an indent. A space was read as 0 dots wide, so lines got too many words.
- The lines of `^TB` are as far apart with an accent, several spaces or a `<` as without.
- A `^FB` that reads upwards and is justified to the right at `^FO` stays at its place with several spaces. It was one line further left.
- `\&` in a text without a text block is printed. It was left out.
- `^IL` is moved by `^LH`, like all other fields.
- A client that keeps sending over TCP, without a pause of 100 ms, gets its labels and replies after half a second. It got none before it stopped.
- An HTTP `POST` to the printer port is answered with 507 when [the printer is full](docs/api.md#a-full-printer). It was a success, although the label was refused.
- When the port of a printer is taken at the start, the log, the web app and `/api/printers` tell so. The printer was off without a reason.
- Names that `/api/roll`, `labels/wait` and the other requests do not know are refused, such as `?txt=Order`. They were ignored, and a test found any label.
- A Set-Get-Do command can arrive in pieces also after a command with parameters, such as `~SD15`.
- Headless mode no longer writes `PRINTING RESUMED` for each label on a roll.
- The check tells which characters of a text the emulator cannot print, such as Cyrillic ones in font 0. They were missing on the label without a word.
- The check reads graphics and fonts in binary form (`~DYR:LOGO,B,G`) as the printer does. It had an error for each byte that looks like a command.
- Barcodes with placeholders such as `{{ean}}` pass the check, also those that can only have digits. The GitHub Action failed.
- Designer: a text that goes on after the last one (`^FT` without a position) is shown where it is printed, and moved from there. It was in the corner.
- Designer: what comes after a recalled format (`^XF`) is shown with the settings of the format, as it is printed.
- Designer: storing a label as a format keeps the font and size of all labels after it, also when another format comes between.
- Designer: a new number of a format field (`^FN`) counts when it is typed completely. After the first digit, the field could take the value of another one.
- Send ZPL and the designer open files in UTF-16, which Windows PowerShell and Notepad can save.
- Diagnostics no longer show "Not printed" for a label that was printed without one barcode.
- MicroPDF417 (`^BF`) with 6 to 8 digits in mode 0 and MaxiCode (`^BD`) in the modes 5 and 6 [are printed](README.md#limitations). They were left out.
- `^BU` with `N` for the check digit no longer has it in the text below the bars.
- UPC-A, UPC-E, EAN-13 and EAN-8 as GS1 DataBar (`^BR` with 7 to 10) have the right height. They were 25 dots high.
- The GitHub Action and the GitLab template only warn about a format (`^XF`) that is stored in another file, as [their guide](docs/github-action.md) says.
- `^JMB` [doubles the size of a label](docs/api.md#settings-for-later-labels), as on a printer. It was ignored.
- `^LT` also counts for the labels after it, like `^LS`.
- A character that belongs to no image in the data of `^GF`, `~DG` or `~DY` is ignored, and the check tells about it. The whole label was not printed.
- A QR code that is one of several (`^FDD0304...`) keeps every `|` too, and `fields` has its data without the instructions before it.
- The check tells which characters font 0 does not have in all character sets, and not only with `^CI28`.
- The check reads the width of bars and squares in mm and inches (`^MU`). It said that wide bars are too thin, and nothing about thin ones.
- The check accepts a field at the right edge of the label that `^FW` justifies to the right.
- The AppImage gets its icon also when another entry of the app menu cannot be read, such as a link to an app that was removed.
- The HTTP API refuses other values than `true` and `false` for `escapes` and `data`, and a `text` or `barcode` that is given twice. They were ignored.

## 6.17.0

### Added
- `printing` in [`/api/status`](docs/api.md#faults-and-waiting-labels) tells whether a copy is being printed, which `~JA` does not stop. Diagnostics show how many copies a `~JA` has cancelled, and the one that still comes out.

- The web page and the desktop app show the roll of labels beside the printer. It turns with each label that comes out, and gets thinner until it is empty.
- "Infinite roll" in the settings, or how many labels a full roll has.

### Changed
- A new printer of the desktop app and the online demo, and one that is added in the web page, starts with 500 labels, and then waits for a [new roll](docs/api.md#paper-on-a-roll). Printers that exist already, in Docker, in the GitHub Action, or added through the API keep an endless roll.
- UTF-8 without `^CI28` is printed [as a printer does it](docs/api.md#utf-8): `Café` becomes `Caf├®`. `fields` have these characters too, and a notification and the check tell what to do: put `^CI28` before it. Labels with `^CI28`, plain ASCII, or codes of the character set print as before.
- Each label keeps the print mode that was set when the printer has accepted it, also over a restart. Another `^MM` later only counts for the labels after it: a peeled label must be taken also when the next one is torn off. See [peel off and apply labels](docs/api.md#peel-off-and-apply-labels).
- What a printer receives over TCP is only read when it is its turn, in [parts of the code that each do one thing](docs/architecture.md#from-a-connection-to-the-dispatcher). `maxPendingBytes` counts for what is on the way and for the labels that wait separately, and a label that does not fit is refused after the silence that ends a job. Only a connection that sends more than the limit and 1024 bytes is reset at once.

### Fixed
- The AppImage has the icon of the app instead of a gear on Linux. For this, it adds itself to the menu of the desktop when it starts.
- `^BC` in the modes A and U reads the codes in its data, such as `>;` and `>8`, when the data starts with one. They were printed as characters.
- A barcode of EAN-13, EAN-8, UPC-A or UPC-E whose command comes before its `^FO` gets the right number of digits too.
- The text that Zebra's drivers send around a label no longer damages a graphic that was stored just before it, nor one that the label recalls.
- An HTTP `POST` to the printer port can have a body in chunks, and a client can send more than one over the same connection. The second one failed with a connection reset.
- Lengths in inches have the right size at 300 and 600 dpi, `^MUD,150,300` changes all lengths, also those that count for later labels, and numbers such as `.5` and `+20` are read.
- Many small labels in one job no longer keep the emulator from answering until all are printed. `~JA` stops them, and the ones that are left are kept at a stop.
- A letter that `^CW` gives a font also counts for the labels after it, as on a printer.
- `~JR` [resets the printer](docs/api.md#settings-for-later-labels), and `^JUS`, `^JUR` and `^JUF` save its settings and go back to them. They only did so for the prefixes.
- The `zpl` of a label, and raw files, have [what earlier labels have set](docs/api.md#settings-for-later-labels) for it. Printed elsewhere, they looked different.
- `^FC` prints the time of the time zone that the emulator runs in, and not UTC. The replay of a [recording](docs/api.md#record-and-replay) prints the time of the recording.
- Complete labels that arrived over TCP just before the emulator is stopped are printed at the next start. They were lost. This also counts for headless mode, which prints them before it ends if it can.
- `^SN` counts with the last 12 digits, as a printer does.
- `setvar` takes `up` and `down` for `media.speed`, and steps such as `+2.5` for `print.tone`.
- `~HM` and `memory.ram_free` tell what is free on drive `R:`.
- The filter of the diagnostics still names the connection when its events are cleared. All events of a job tell which connection has sent it, so labels of a large TCP job are no longer listed as "Not over TCP".
- Warnings and errors stay on the screen when many "Label saved" messages follow.
- An example of the web app looks the same on every printer: with an empty roll, with the label sensor, and after a `^POI` or `^LH` too. All of this is as before when the example ends, and none of its labels are left waiting.
- The examples tell that the emulator keeps `^LH`, `^LR`, `^PM` and `^PO` for the next labels, and that the free memory of `~HM` changes.
- Settings, Faults, Diagnostics and Send ZPL take the focus when they open, and give it back to their button. They were hard to reach with the keyboard.
- A link to another example works in a tab in which the web app is open already.
- Logging out ends the session in all tabs of the browser. A tab whose session has ended connects again if the browser has a newer one.
- A recording that ends just before a full printer resets a connection can be replayed.
- `^A` without a height, such as `^A0N`, has the size of the last `^CF`, as Zebra describes it. It was printed 9 dots high.
- `^FR` counts for a graphic also when it comes after it in the field, as it does for texts.
- The codes of `^FH` in a serial number (`^SN`) are printed as characters, and counting starts from those. In the designer, a counter can have commas, `^` and `~`, which it left out.
- New elements in the designer are where they were put, also when the label has a `^LH`.
- A label that a full printer refused could still change the print mode, and so print a label that waits for the start signal of an applicator. It changes nothing any more: no settings, no [prefixes](docs/api.md#prefixes), and no files on the drives. A `^CT` in it could make the next `~JA` do nothing, and an `^ID` or `^IS` in it deleted or stored files for good. `~JA`, `~PP` and `~PS` in it still count, [like on a printer](docs/api.md#a-full-printer).
- With `tcpDelay`, a full printer reset the connection when `~JA` and a new label came together, and lost both. The label now waits until the `~JA` has made room, and keeps its place before what other connections send later.
- Commands such as `~HS` of one client no longer take the room of a label of another one when the printer is almost full. `full` in `/api/status` and `~HS` do not count them either.
- With `tcpDelay`, a command such as `~HS` after `~JA` and a new label no longer resets the connection of a full printer. Commands also have their own room while the label waits for the `~JA`.
- A label that arrives over TCP in parts was lost when the label before it changed the [prefixes](docs/api.md#prefixes), and was refused or still delayed. It is now read with the prefixes that count once the one before it is handled.
- Over TCP, a `^CC` or `^CT` at the very end of the data did not change the prefix.
- A command such as `~HS` right after a label that replaces another one (`~JA`, the label, `~HS`) no longer resets the connection of a full printer and loses the label, however soon it follows.
- Queries that `tcpDelay` holds behind a change of a prefix no longer take room from labels. An empty printer could answer with 507.
- `tcpDropAfter` counts from zero again when it was switched off and on, also for a connection that sent nothing meanwhile.
- A recording that starts while a connection is open can be replayed with `tcpDropAfter`, and after a change of `keepTcpSocket`. It now has the connections that were open.
- Commands that wait behind a change of a prefix by another connection no longer count as labels when they arrive. A full printer could reset the connection, and lose a `~JA`.
- A format that prints nothing, such as one with settings or a stored one, is never refused over TCP either. A full printer reset the connection.
- An image that is only stored, with `^IS` and `N`, reaches a full printer over TCP also when its ZPL arrives in parts. The connection was reset before the `^IS` came.
- An incomplete label that does not fit takes no room from the labels of other connections while its end is awaited.
- Over TCP, nothing after a label is handled any more that gets too large for `maxPendingBytes` with the format that it recalls. A `~JA` behind it cancelled the labels before.
- Diagnostics only count what is really lost when a full printer resets a connection, and tell how much was not read yet.
- When a full printer resets a connection, the complete labels that fit are printed, also if more followed in the same moment.
- With `tcpDelay`, a connection was closed after its first job, so the answer to a command that it had sent meanwhile was lost.
- A replay could stand still for ever at a job that `tcpDelay` holds.
- A [replay](docs/api.md#record-and-replay) finds a label that is printed too often also after a `~JA` that had nothing to stop.
- A recording can start in the middle of a copy, or after the start signal for one. Its replay waited for another signal, or printed the copy again.
- A recording in which a full printer has reset a connection can be replayed. The address of the client counted as a difference.
- With `--zpl-attach`, a copy that was still being printed at the end of a test no longer shows up in the next one.
- The odometers (`! U1 getvar "odometer.total_label_count"`, `~HQOD`) no longer count labels that could not be rendered.
- `timestamp` of a label comes from the same clock as `queuedAt` and `startedAt`. A label could seem to start before the one before it was finished.
- A damaged [recording](docs/api.md#record-and-replay) is refused with a reason before it is replayed: all its parts are checked now.
- The server closes every WebSocket connection that is not for the web interface, and a client that resets one does not matter to it.
- A printer that receives thousands of labels with `^XF` at once does not stand still any more. Data over TCP is only read once, however many labels it has.
- A printer with thousands of waiting labels got slower with each one, because it counted all copies again.
- A large job that arrives over TCP in many pieces takes no longer than one over HTTP.
- An HTTP `POST` over TCP is complete when it has all bytes of its `Content-Length`. A pause within it, or after its header, lost labels. One that ends too early now gets 400, and nothing of it is printed.
- `~DG`, `~DY` and `~DU` can arrive over TCP with pauses: the printer waits for the number of bytes in their header. One that ends too early is an error, and is not stored.
- Images in binary form (`^GFB`, `~DYE:X,B,G`) are printed as they are, over TCP and with `/api/print`. Bytes that are no UTF-8 were damaged, and bytes that look like commands were run.
- A Set-Get-Do command such as `! U1 getvar` can arrive over TCP in pieces.
- A client that has finished sending, but still reads, gets its replies, for example `nc -N` or `shutdown(SHUT_WR)`. The printer closed the connection first.
- `^LH`, `^LS`, `^PO`, `^PM`, `^LR`, `^FW`, `^CF` and `^BY` also count for the labels after the one that sets them, until other ZPL does, as Zebra describes it. Each label was printed as on a new printer.
- `^SN` without leading zeros goes on with 10 after a 9 with a space before it, and `fields` in the API has the same numbers as the label.
- The characters STX and ETX (02 and 03 hexadecimal) are read as `^XA` and `^XZ`.
- `^BE`, `^B8` and `^BU` with too few digits get zeros in front, and only use the first ones of too many. The whole label was not printed. [The check](docs/api.md#check-zpl) tells about both.
- Images with `:B64:` data in `^GF`, `~DG` and `~DY` are printed. A wrong checksum of `:B64:` or `:Z64:` data is an error that names it.
- A full disk no longer destroys the settings of the printers. They are only replaced once the new ones are written completely, and a file that cannot be read is kept under [another name](docs/docker.md#web-ui-and-api).
- Stopping the web server or the desktop app no longer loses labels that it was printing. The next start prints the rest.
- With `SIMULATE_SPEED`, headless mode stops after the copy that is being printed, and prints the others at the next start. It went on until the queue was empty, so Docker killed it. See [waiting labels](docs/api.md#faults-and-waiting-labels).
- A label size in pixels has 96 pixels to the inch, as in the web app. The printer used 96.5, so 384 x 576 pixels were less than 4 x 6 inches. The designer now also has the same dots as the printer for every other size.
- Wrong values are refused instead of having odd effects, with what is possible: `TCP_DELAY=2s`, `FILETYPE=png` or `UNIT=MM` stop the start of the emulator, and `{"unit":"mm"}` for [`/api/config`](docs/api.md#settings) gets 400. Switches in variables can only be `true`, `false`, `1` or `0`, and any other value stops the start.
- A label size of more than 15 x 39 inches, such as millimeters with inches as the unit, is refused by the settings panel, the API and the variables. Each label was lost with "unreachable". If a label cannot be rendered because of its size, the error now names the size.
- `/api/roll` without `labels` answers 200 on a printer whose roll is endless, as it is on a new one, and leaves it so. It answered 400.
- With `LABELARY_URL`, a server that does not answer stops the printer for 10 seconds instead of 5 minutes, and then the next label is tried. The error has the cause, such as `ECONNREFUSED`, and an answer that is no image, such as a login page, is an error instead of a printed label.
- Two emulators with a password on one host no longer log each other out in the browser.
- JSON that is sent to the API without the header `Content-Type: application/json`, as `curl -d` does, gets 400 with what to send. It was ignored, and the answer was `"success":true`.
- A new printer gets a port that no other program uses either. When another emulator had the next port, `create()` of the clients failed each time.
- A new printer without a name no longer gets the name of one that exists, after another one was removed.
- A label that cannot be saved to disk is in the log of the server, in Diagnostics, and in `saveErrors` of [`/api/status`](docs/api.md#faults-and-waiting-labels). Only open browsers were told.
- `ready()` of the JavaScript, Python and .NET clients ends when its timeout is over, also when a server accepts the request and stays silent. It waited for 30 seconds.
- Variables of the workflow or job, such as `PROFILE` or `MODEL`, no longer change the printer of the GitHub Action and of the GitLab template, or keep it from starting. When the emulator stops at its start, the step of the GitHub Action ends at once instead of after 30 seconds.
- Patterns inside braces work for the GitHub Action and in GitLab CI, as in `{labels/**,other}/*.zpl`. Files were left out, and the check was green.
- VS Code also shows and saves the labels after a `^PQ4,2` or `~PP`. They were left out without a word.
- The desktop app lost all open designs, and settings such as the dark mode, when another program had its port at the start. It now takes them along to another port.
- Two browser tabs with the designer no longer overwrite each other's designs. After a reload, each tab has what was opened, changed and closed in any of them. If the same label was changed in two tabs, both versions are kept, and a message tells it. Labels that were torn off at different printers stay so too.
- The designer tells when a label or its table is too large for the browser to keep. The other labels are still kept, also when they are changed later.
- The settings of the printer are put back also when an example is interrupted: when the page is closed, loaded again or logged out, or loses its connection. If the server or the desktop app stops meanwhile, it starts with the settings from before the example.
- Diagnostics show new events after a restart of the server, without opening them again. `/api/diagnostics` has the time when the numbers of the events [started](docs/api.md#diagnostics).
- The web app shows when it has no connection to the server, and when it is back. The printer still said "Ready".
- Designer: a value of a variable or of a format field (`^FN`) is printed as it is, also with `^`, `~` or an underline in it. It lost them, or printed another character.
- Designer: copies and reordered elements look as before when `^FW`, `^CF`, `^BY`, `^LR`, `^MU` or `^LH` stands between them.
- Designer: labels in mm or inches (`^MU`) are shown and changed in their own unit. A new text could be 8 times too large.
- Designer: ZPL with other [prefixes](docs/api.md#prefixes) or another separator (`^CC`, `^CT`, `^CD`) can be changed on the canvas. The first change writes all of it with `^`, `~` and commas.
- Designer: a text that no longer wraps in a text box has spaces instead of `\&`. The lines are back when it wraps again.
- Designer: ZPL files with images in binary form (`^GFB`, `~DY`) were damaged when they were opened. Their images are now written as text, and the designer tells so. It also warns before it saves compressed images or a file that is not in UTF-8.
- Designer: pasting into an empty text, and settings such as the number of copies, make a complete label.
- Designer: the error correction of a QR code can be changed without a change of its data, also with the modes `M,N`, `M,A` and `M,B`.
- Designer: a comma in a counter, the direction of a text area (`^TB`), and the size of a text in a font of `^A@` without a file are written correctly. MaxiCode and QR codes, which cannot be turned, no longer have a direction. A new number of copies keeps the other settings of `^PQ`.
- Designer: elements that you move together keep their distances at the edge of the label.
- Designer: a label that is saved or copied as an image is what the printer prints, with `^LT`, `^LS`, `^POI` and `^PMY`. The canvas tells which of them it leaves out.
- Designer: the lower handle of a PDF417 follows the pointer. The code grew several times faster.
- [The check](docs/api.md#check-zpl) tells when `^FS` is missing between a barcode and a symbol, and goes on with the other labels. It answered with an error instead, as it did whenever a label could not be rendered.
- `~` ends the data of `^FD` in `fields`, `labels/wait` and the check too, as on the label, and the check warns about it. To print one, write `_7E` with `^FH`. A test for `http://x.example/~joe` passed although the QR code only had `http://x.example/`. After `^CT`, the new character ends the data, also on the label.
- [Reading the barcodes](docs/api.md#read-the-barcodes) of a label returns the characters of a Code 39 as they are, such as `PART/A1`. Those with `$`, `%`, `/` or `+` were read as extended Code 39, and `-` with 8 digits as a PZN, so they were unreadable.
- The check knows `^LS` and `^LT`, also from an earlier label, and the conversion of `^MU`, such as `^MUd,150,300`. It accepts `^MUd,600,600`, which switches that off.
- `x` and `y` in `fields` are in dots, also with `^MUM` and `^MUI`.
- The check warns when a UPC-E is that of another product, because its manufacturer cannot have the product number, when mode U of `^BC` does not have 19 digits, and when `^GS` has no letter from A to E.
- Checking ZPL with thousands of mistakes no longer takes long.
- The [variables](docs/docker.md#environment-variables) of the first start are saved at once. A new container with the same volume but without them had the default size, unless a setting was changed meanwhile.
- A printer with a setting that is refused today, such as a width of 16 inches from an older version, has all its settings back after an example and after a test with `--zpl-attach`. It kept those of the example or the test.
- Settings are saved again when only `config.json` can be written, and not its folder. The file also keeps its owner and permissions, and a link to a file that does not exist yet stays a link.
- When the settings cannot be saved, `saveErrors` in [`/api/status`](docs/api.md#faults-and-waiting-labels) and the web app say so. Only the log had the reason.
- A damaged `config.json` that cannot be copied is not overwritten.
- The [GitHub Action](docs/github-action.md) and the [check for GitLab](docs/gitlab-ci.md) refuse a label size that cannot be printed, such as 101 x 152 without `unit: mm`. They checked for a label of 101 inches, and found no mistakes.
- The printer of the GitHub Action and of the GitLab template ignores a variable `LABELARY_URL` of the workflow or job. It sent all labels there.
- pytest: `@pytest.mark.zpl_printer(profile=...)` also changes the density, model and firmware with `--zpl-attach`.
- Headless mode keeps how many labels are left on the roll. Each restart put in a new one. For a new roll, start it with another `ROLL_SIZE`, or once without it.
- The [documentation](docs/api.md#faults-and-waiting-labels) says how many labels can be printed again after the emulator was killed.
- The web server refuses a wrong `PORT`, such as `80a`, and an empty one is 4000.
- Two emulators on one computer no longer give new printers the same port when both add one at the same time. A new printer does not get a port either that another program only uses at `127.0.0.1`.
- The GitHub Action and the check for GitLab also check files that are links, or in folders that are links. They only read the folders that a pattern can match, so another one without permission does not stop them.
- `/api/roll` refuses `left` for an endless roll. It answered with success, and did nothing.
- A setting that somebody changes while an example plays on the same printer stays, and is saved. The end of the example undid it.
- After an example, what its labels have set for later ones, such as `^FW` and `^LS`, is put back. All later labels were turned or shifted.
- The desktop app ends when it is asked to quit while nothing is printed. It went on without a window, and could not be started again.
- Code 93, Code 11, Codabar, EAN, UPC and other barcodes with a text look the same in millimetres and inches (`^MUM`, `^MUI`) as in dots. The text was in the wrong place, or the label was not printed.
- `^CI` stays for later labels, as on a printer and in the designer.
- Codes of `^FH` such as `_E1` print the characters of code page 850 without `^CI28`, here ß, and those of Windows with `^CI27` and `^CI31` to `^CI36`. More than half of them were others. `fields` have the same characters. With `^FH`, the national character sets `^CI1` to `^CI12` replace `\`, `~` and others too.
- `^A` without a size has that of `^CF` also for a letter from P to V that `^CW` gives a font.
- A text with letters that are larger than any label no longer takes seconds to draw.
- `^CF` without a size has the last one, and with only a width, the height is in proportion.
- Without `^FS`, a text or barcode goes on after the next `^FO`, so only its last data and position count. The designer and `fields` now tell the same as the label.
- "Send ZPL" opens files with binary images, and files that are not in UTF-8.
- Labels that are still printed when others are torn off stay in the printer. With copies, some of them were gone too.
- Designer: changing, deleting, moving, pasting or reordering an element leaves all others as they are, also on later labels. A wider barcode changed the ones after it, and with a deleted element, others lost its `^BY`, `^FW` or `^CF`. Such a setting now stays, or is put back right after the element.
- Designer: the canvas shows what earlier labels have set as it is printed: `^LS`, `^PO` and `^PM` count for later labels too, and `^MU`, `^PA` and `^FE` do not.
- Designer: a label without `^PW` and `^LL` has the size of the one before it, as on the printer.
- Designer: a copied text keeps its characters and font when `^CI` or `^CW` comes before it. Its copy names the file of the font, with `^A@`.
- Designer: codes of `^FH` that are not UTF-8, such as `_82` for `é`, are shown as they are printed, and stay when the text is edited. They were lost.
- Designer: line breaks stay in the data of QR codes, Data Matrix, PDF417 and Aztec codes, also those in the values of variables. They became spaces.
- Designer: a QR code keeps its error correction when it is filled in when printed (`^FN`), and is printed with it.
- Designer: a new format field gets a number that no other label of the design has. Both had the same value.
- Designer: labels with more than 1000 elements are drawn completely. The designer drew them again and again, without end.
- Designer: a table that was too large to be kept is kept as soon as there is room for it, for example when another label is closed.
- An error in ZPL is no longer left out of the [check](docs/api.md#check-zpl) when more than 100 warnings come before it, so the GitHub Action and GitLab CI fail then. If there are more than 100 problems, it tells how many are missing.
- What commands such as `~HS` in an HTTP `POST` to the printer port reply is now in `response` of the answer. It followed the answer before, so the next request over the same connection failed.
- Waiting labels, and what is stored on `E:`, are tried again when they cannot be saved, for example on a full disk, and at the latest when the emulator stops. `saveErrors` in [`/api/status`](docs/api.md#faults-and-waiting-labels) names them until then. Only the log did, and they were lost.
- The README tells how to install the Java and the .NET client from a copy of the repository. They are not on Maven Central and NuGet yet.
- VS Code: "Save PNG" saves up to 500 labels, and not only 50. It tells which labels cannot be printed, and the others keep their numbers.
- A misspelled [setting](docs/api.md#settings), such as `zplPaperout`, is refused with its name, and so is an empty name of a printer. The answer was `success`, and nothing had changed.
- The warning "Need to Calibrate Media" of `~HQES` is set with `hqesNeedToCalibrateMedia`. Its name was `hqesRibbonNearEnd`, which still works, but has nothing to do with the ribbon.
- `^JUS`, `^JUR` and `^JUF` count at their place in a label: what comes after `^JUS` is not saved, and what comes before `^JUR` is lost.
- The Docker image gets healthy with an empty `PORT` too.
- JavaScript client: a timeout can have a fraction, and an address without `http://` is refused with a message that says so. Both told that the emulator cannot be reached.
- Designer: a resize ends when the button is released, also outside of the canvas or when a touch is cancelled. It could go on later and overwrite other edits, or the label in another tab.
- Designer: a label that recalls a stored format (`^XF`) is shown filled in, with a format from the same file or from the printer. Select it to change its values.
- Designer: a file opens with the first label that has something to print, and **Print** works when any of its labels has. Files of printer drivers opened as an empty label that could not be printed.
- Designer: digits stay when the kind of a barcode changes to one that can have them, each paste is a little further than the one before, and Ctrl + Z works right after a checkbox or a list.
- Designer: a position with a variable, such as `^FO{{x}},20`, keeps it when the element is moved. New elements are where they are put, also after `^FWN,1`.
- Designer: tables that Excel saves as Unicode text (UTF-16), or with a first line such as `sep=;`, are read correctly.
- Designer: in small windows, the variables are below the properties, and the notice about commands that the canvas leaves out can be read. A second finger no longer moves an element.
- A `_` in the data of a Data Matrix (`^BX`) is printed as it is, unless the command names `_` as the escape character. `PART_123` became other data, and `user_name` lost the label. `~` can be the escape character too.
- A barcode with data that it cannot have no longer keeps the whole label from printing. It is [left out](docs/api.md#data-that-a-barcode-cannot-have), and an error tells which one and why.
- Code 128 (`^BC`) takes characters that are not ASCII, as UTF-8.
- The text of `^BC` has the font of `^A` in the same field. Without a size, the squares of `^BX` and the rows of `^BF` follow from the height of `^BY`, and `^B7` without columns has the shape that Labelary gives it.
- `^FE` puts the data of numbered fields, or parts of it, into a text or barcode. Stored formats with it printed the marks.
- Data for a stored format with `^CI28` before it, such as `Café`, is printed as it is written. It got the character set of the format.
- `^CI3` prints `IJ` and `ij` for `\` and `|`, and the replaced characters of all character sets are also printed in text blocks, where `\\` stands for a backslash.
- Text blocks are printed as on a printer in more cases: `^FB` indents the lines after the first one, and has the codes `\\` and `\-`. `^TB` prints `<<>` as `<`, and no longer cuts off accents. Both keep several spaces in a row.
- A `^FT` without `x` or `y` goes on after the last field, also after a barcode or a field with `^FO`. `fields` and the check have the position where it is printed.
- A field without a position is at the `^LH` also after other fields. It was in the corner of the label.
- `^FM` places a PDF417 or MicroPDF417, with [its first position](README.md#limitations).

## 6.16.0

### Added
- `/api/roll` can put in [a used roll](docs/api.md#paper-on-a-roll): `{"labels":500,"left":20}`.

### Fixed
- A start signal that an applicator sends twice for one label no longer starts the label after it. While the only label is on its way out, `start-print` answers with 409.
- When a printer that is on is changed to an address that does not work, labels that it has received and not handled yet are still printed, and connections stay open. They were lost.
- A [replay](docs/api.md#record-and-replay) finds a label that is printed too often also in the last 100 ms of a recording. In a short recording, it found none.
- A recording has the cancellation of a scenario. The replay went on with the cancelled steps.
- `~HS`, `~PS` and `~JA` work over TCP while a printer is [full](docs/api.md#a-full-printer) because of `maxPendingBytes`. The connection was reset. `full` in `/api/status` and `~HS` report this limit too.
- `maxPendingBytes` counts the bytes of a label also when it comes over HTTP or waited over a restart. It counted characters, so a label with Japanese text could be larger than the limit.
- With `--zpl-attach`, the pytest fixture gives each test an endless roll, and puts the roll of the printer back afterwards. A test that had used up the paper, or left a label for an applicator or a scenario, disturbed the next one.

## 6.15.0

### Added
- Limits for what a printer keeps: at most 100,000 waiting labels and 100 MB of ZPL that is not printed yet. More is refused with a reason, so a test that goes wrong no longer uses up the memory. Set lower limits to test [a full printer](docs/api.md#a-full-printer).
- [Paper on a roll](docs/api.md#paper-on-a-roll): a printer can run out of labels in the middle of a job, and go on with a new roll.
- [Print speed](docs/api.md#print-speed): labels can take as long as on a real printer. Each label has the times when it was received, started and finished.
- [Peel-off and applicator](docs/api.md#peel-off-and-apply-labels): the next label can wait until one is taken, or for a start signal.
- [Fault scenarios](docs/api.md#fault-scenarios): set and clear faults after an exact number of labels, or after a time.
- [Printer profiles](docs/api.md#printer-profiles), with one that leaves `~HS` without an answer while it cannot print.
- [Diagnostics](docs/api.md#diagnostics): see each connection, command, reply and label of a printer as it happens, and why a label waited or a reply is missing.
- [Record and replay](docs/api.md#record-and-replay): record a session, and do the same with a new printer. It shows the first difference.
- Tests can check what a scanner reads from a label. `matchBarcodes()` of the JavaScript client and `match_barcodes()` of the Python client read the barcodes in the finished image, and fail if one is covered, missing, there too often, or holds something else than expected. That includes an SSCC whose check digit the printer has replaced. `scan()` and `GET /api/labels/latest/scan` [list what was read](docs/api.md#read-the-barcodes).
- The [accuracy page](https://sshaizkhan.github.io/zpl-printer-emulator/accuracy/) also compares what the barcodes hold, separately from how the labels look.
- [Templates for GitLab CI](docs/gitlab-ci.md): one checks ZPL files and shows the mistakes in the merge request, and one gives the tests of a job a printer.
- The Docker images also accept `in`, `cm` and `mm` for the variable `UNIT`.
- [Fixtures](fixtures/README.md): labels with invented data and known results, to test a printer or a client with. A manifest lists how each looks, what its barcodes hold and what a scanner reads, also for labels that must fail.
- An [example project in Go](examples/go) for the way from an ERP to the pallet: repeated shipments and paper that runs out do not print a label twice, and a person decides when a reply was lost.
- The Python client has a [fixture for pytest](python-client/README.md#pytest), `pip install "zpl-printer-client[pytest]"`: `zpl_printer` is a printer for each test, also in parallel ones, and is removed however the test ends. It can use an existing printer instead when a container has fixed ports, and save the labels and the status of the printer when a test fails.
- `host` of a printer in the Python client, to print to together with `port`.
- A [client for Java](java-client/README.md): it waits for labels, reads their texts and barcodes, compares them with reference images and simulates faults. With [Testcontainers](java-client/README.md#testcontainers), it starts an emulator for each test on free ports. The [pallet labels in Java](examples/java) use it.
- The GitHub Action has the output `java-client`, the folder to install the client from.
- A [.NET client](dotnet-client/README.md) for automated tests, like those for JavaScript and Python. The GitHub Action has its folder in the output `dotnet-client`, and the [C# example](examples/csharp) uses it.

### Changed
- If you send ZPL with line breaks as `\n` to the HTTP API, add [`?escapes=true`](docs/api.md#send-zpl). Text that you paste in the web app is still converted.

### Fixed
- Printers that save labels to the same folder no longer overwrite each other's files.
- When a printer that is on is changed to a port that is in use, it stays on at the old port with its old settings, and the API answers with 409. It was off, and the API said that all was well.
- A label is not lost when its `^XA` arrives in two parts with a pause between them. The same goes for commands such as `~HS`. What is complete before such a part is printed at once.
- `print` and `check` of the HTTP API, and the web app, take a backslash as it is, like the TCP port: `^FDRack\north^FS` was printed as `Rackorth`.
- The check does not report the commands that Zebra's drivers send first (`CT~~CD,~CC^~CT~`) when they come between two labels.
- The check reads what follows a binary image (`^GFB`), also when the image was read as text and has fewer characters than bytes. It took part of the next commands for the image.
- The designer stays fast when the ZPL has hundreds of empty lines inside a command.
- **Beautify** in the designer keeps `^CC`, `^CT` and `^CD` together with the new character, and the commands of the drivers between two labels. It put line breaks into them, which changed what they do.
- `fields` of a label has the right type and text when commands such as `^BC`, `^FH` or `^FB` come before `^FO`. A barcode was listed as a text.
- Barcodes and centred blocks of text (`^FB`) are also drawn like on a printer when `^FO` or `^FT` comes after their commands, as in `^B9N,50^FO50,50`. Some `^B9` were not printed at all, or had the wrong check digit.
- Copies count with `^SF` also when it or `^FH` comes before `^FO`.
- Settings such as `^PW`, `^CF` and `^CI28` before a `^FN` whose data is used in another field are no longer lost, and neither is a graphic without `^FS` before it.

## 6.14.0

### Added
- An [extension for VS Code](vscode/README.md): it shows the labels of a `.zpl` file while you type, marks mistakes, and lists and explains the commands. It works offline. Install the `.vsix` file of the release.

## 6.13.2

### Fixed
- `^B9` shortens long numbers like a printer. When the manufacturer code ends in 000, 100 or 200, such as in `2300000451`, the barcode was that of another product.
- `^B9` has the right check digit when the short number ends in 4, such as `234574` or `2345000007`. Scanners could not read the barcode.
- `^B9` also prints numbers of other lengths than 6, 7, 10, 11 or 12 digits, as a printer does. They were an error. Of more than 10 digits it only uses the first 10, and the check warns about it.

### Changed
- If your tests compare labels with reference images, the UPC-E barcodes above look different. Look at the differences and save the images again.

## 6.13.1

### Fixed
- Blocks of text with `^TB` are in the right place when they are turned or justified to the right with `^FT`. They were 100 dots or more away from it.
- Texts from top to bottom (`^FPV`) that are justified to the right are in the right place, and so are blocks of text (`^FB`) that are read upwards and justified to the right with `^FO`. They were about a line away from it.
- Turned barcodes that are justified to the right and would start outside the label are cut off, as on a printer. They were moved onto the label.
- The long bars of EAN-13, EAN-8 and UPC-A are one dot longer, as on a printer.
- The symbols of `^GS` are up to two dots larger and have smoother edges.

### Changed
- The renderer is Labelize 1.16.3.
- If your tests compare labels with reference images, EAN-13, EAN-8, UPC-A, `^GS` and the fields above look different. Look at the differences and save the images again.

## 6.13.0

### Added
- The check reads the barcodes of a label back, and warns when a scanner cannot read one: something is printed over it or too close to it, or it is white on black. It also mentions bars and squares of less than 0.15 mm, and Data Matrix without quality 200, which most scanners cannot read. See [Check ZPL](docs/api.md#check-zpl).

### Fixed
- The GitHub Action no longer hangs at the end of its step, which happened now and then with Node.js 24.

## 6.12.3

### Fixed
- The check finds a PDF417 (`^B7`) that is not printed because its data does not fit in its rows and columns. The label was printed without it, and without a message.
- `^BQ` that is justified to the right leaves as much room at its right side as in Labelary, which depends on its size.
- `^B9` and `^BL` that are turned and justified to the right are no longer 13 dots or more too far to the left. The same goes for `^BE` and `^B8` with a module width of 3 or more.

## 6.12.2

### Fixed
- The digits below EAN-13, EAN-8 and UPC-A barcodes with a module width of 1 or 2 (`^BY`) are as wide as on a printer. They were about half as wide.

### Changed
- If your tests compare such labels with reference images, the digits look different. Look at the differences and save the images again.

## 6.12.1

### Fixed
- The text of Code 11, Code 93 and Codabar shows the start and stop characters, and the check digits of Code 11.
- The bars of the first and the last digit of UPC-A are as long as those at the edges.
- The bars of POSTNET, PLANET and Intelligent Mail (`^BZ`, `^B5`) have the right distance when the module width of `^BY` is odd. The number of an Intelligent Mail barcode is small and in groups.
- Plessey (`^BP`) uses the bar ratio of `^BY` and has the right stop pattern.
- The digits above a UPC/EAN extension (`^BS`) are close to the bars.
- Centred lines of `^FB` are half a space further to the left, except before `\&`.
- Bitmap fonts grow up to 10 times their size, font `B` has the right width, and font `D` is no longer bold.
- Symbols (`^GS`) are round instead of a fifth too high.

### Changed
- If your tests compare labels with reference images, labels with these commands look different. Look at the differences and save the images again.

## 6.12.0

### Added
- Labels that wait because of a fault or a pause survive a restart of the emulator, in the web app, the desktop app and headless mode. If the fault is still set, they go on waiting. Otherwise they are printed. They are in the folder `waiting-labels` beside the settings, so a Docker container that is replaced needs a volume for `/app/config` to keep them.

## 6.11.2

### Fixed
- `^FT` is the bottom of the short bars of EAN and UPC barcodes. They were 12 or 13 dots too high.
- Symbols (`^GS`) start exactly at their position, stand on the line of `^FT`, and can be justified to the right.
- Text blocks (`^FB`) that are turned by 180 degrees start at the right height. They were up to about 60 dots off, depending on the number of lines.
- Texts from right to left (`^FPR`) that are justified to the right are where Labelary puts them.

## 6.11.1

### Fixed
- Fields that are justified to the right, as in `^FT300,100,1` or with `^FWN,1`, end where a printer ends them. `^FT` ignored this for texts, barcodes and images, and `^FO` for barcodes, images and texts that are turned by 90 or 270 degrees.
- The stacked kinds of GS1 DataBar (`^BR` with 3, 4, or 6 and a number of segments) have rows of the right height, so they can be scanned.
- MSI barcodes (`^BM`) use the bar ratio of `^BY`.
- An `H` at the start of a line was drawn as gray and black stripes when font `0` was 75 or 150 dots wide, as were an `I` at 195 and an `l` at 165.
- The text under a Code 128 barcode is no longer wider than on a printer when a large font is set with `^CF`.

### Changed
- Some Code 128 barcodes have other bars than before, with the same content, and the text under barcodes looks slightly different. If your tests compare labels with reference images, look at the differences and save the images again.

## 6.11.0

### Added
- Images can be resized in the label designer, by dragging or by typing their size. They are drawn anew from the picture that was added, so they stay sharp. Stored graphics are enlarged in whole steps with `^XG`.
- Elements can be grouped with Ctrl + G, and are then selected, moved, aligned and copied as one. A comment such as `^FXgroup 1` keeps this in the ZPL.
- The designer makes stored formats: **Store it on the printer as a format** writes `^DF`, and texts and barcodes can be filled in when printed (`^FN`), with a name and a number. Their values are typed beside the label or come from a table. **Print** stores the format and prints it, and the ZPL that your application sends to print it can be copied.

### Changed
- Copies of several elements are printed in the same order as the originals.

## 6.10.2

### Fixed
- A `T` at the start of a line was drawn as gray and black stripes when font `0` was 40 dots wide, as in `^A0N,40`.
- An element of the label designer that was dragged and released quickly could end a little before the place of the pointer.

## 6.10.1

### Fixed
- The label designer closed an opened label when another file was opened, or several were dropped at once. Each one now gets a tab.
- An empty cell of a table was printed as the name of its variable, such as `{{city}}`.

## 6.10.0

### Added
- The label designer has a real editor for ZPL: a list of commands while you type, an explanation of the command and parameter at the caret, line numbers, folding, search, underlined mistakes, and **Beautify**, which puts each field on a line of its own.
- Values for variables from a CSV file. Step through its rows on the label, check all of them for texts that are cut off and barcodes that do not work, and print them all.
- Variables can be written in another way than `{{name}}`, such as `${name}`.
- Several labels can be open in tabs. They are all there again after a restart, and a dot marks those that are not saved in a file.
- Links that [contain a label](docs/api.md#links-with-a-label), and open it in the designer or the online demo. **Share** also copies the label as an image or saves it as PNG.
- More elements: counters, date and time, symbols, text areas, ellipses, upright and diagonal lines, and texts in your own font. Barcodes can also be Code 11 or GS1 DataBar.
- Fonts that are stored with `~DY` or `~DU` are printed by `^A@` and `^CW`. ZPL checking tells when one is not stored.
- The designer turns the view, shows the dot under the pointer, and opens files that are dropped on it.
- `GET /api/commands` lists the commands of ZPL with their parameters, and `GET /api/files` what a printer has stored.

## 6.9.0

### Added
- A new label designer. It works on the ZPL itself: what you change on the canvas changes only its own commands, and what you type in the ZPL appears on the canvas. Every element looks as the printer draws it.
  - Texts, text boxes, 13 kinds of barcodes, boxes, lines, circles and images, which are turned into dots.
  - Rulers, snapping, aligning, several elements at once, undo, and the usual keyboard shortcuts.
  - Variables such as `{{name}}`, with values to try them.
  - Any ZPL file can be opened, and a printed label with its **Design** button.

### Changed
- The new designer takes the place of the old one. It saves designs as ZPL files, and cannot open the JSON templates of the old one. Export those as ZPL before you update.

### Fixed
- Labels with large images were drawn slowly. One with a photo of 92 x 50 mm took 2 seconds, and now takes 0.1 seconds.

## 6.8.0

### Added
- Headless mode keeps formats, graphics and images on drive `E:` when it restarts, in the folder `CONFIG_DIR`. In Docker, a volume for `/app/config` also keeps them when the container is replaced.
- ZPL checking finds texts that need more lines than their `^FB` allows. A printer prints the rest over the last line.
- Example projects in [Java](examples/java), [C#](examples/csharp) and [PHP](examples/php).

### Fixed
- The HTTP API closed the connection to clients that ask for HTTP/2, such as the `HttpClient` of Java.
- Settings could not be saved if the folder `CONFIG_DIR` did not exist.

## 6.7.0

### Added
- A [Python client](python-client/README.md) for automated tests, like the one for JavaScript. The GitHub Action has its folder in the output `python-client`.

## 6.6.1

### Fixed
- The web and desktop app no longer show "EN Systems", a name from an earlier project. The version links to this project instead.

## 6.6.0

### Added
- An [online demo](https://sshaizkhan.github.io/zpl-printer-emulator/) that runs the emulator in the browser, without installing anything.
- An optional password for the web app and its API, set with the environment variable `PASSWORD`: browsers get a login page, and programs send it as [described](docs/api.md#password). `GET /api/health` tells without it whether the server runs.
- [Connection faults](docs/api.md#connection-faults): the TCP port can answer late, never answer, or drop connections halfway through a label. Set them in the Faults panel, through the API or with `setFaults()` of the JavaScript client.
- `^IS` stores a label as an image, which `^IL`, `^IM` and `^XG` recall.
- Formats, graphics and images on drive `E:` are kept when the web or desktop app restarts, like on a printer. Those on `R:` are lost.
- `^SF` counts up the characters of a field from copy to copy, in digits and letters. The ZPL check finds masks and increments that do not count.
- `^CC`, `^CT` and `^CD` change the characters that start commands and separate parameters, until other ZPL changes them. The ZPL check follows them.

### Fixed
- After ZPL that crashes the renderer, such as `^A0N,99999`, no label was drawn until the emulator was restarted.
- `^GB`, `^GC`, `^GD` and `^GE` after `^FT` stand on that position. They were too low by their height. Right justification with `^FO`, `^FT` or `^FW` also counts for them.

## 6.5.0

### Added
- Docker images for Intel and ARM are published with every release: `ghcr.io/sshaizkhan/zpl-printer-emulator`, and the same with `:headless`.
- Docker: the variables of the headless image also set up the first printer of the web image, such as `WIDTH` and `DENSITY`.

### Changed
- Docker: the first printer of the web image is on after the first start. Set `IS_ON=false` for the old behaviour.

### Fixed
- Docker: the web image stops at once, not after ten seconds.

## 6.4.0

### Added
- A [GitHub Action](docs/github-action.md) checks the ZPL files of a project, shows mistakes at their line in a pull request, and gives its tests a printer.
- Two example projects with tests: a [webshop in Node.js](examples/node) that prints shipping labels, and [shelf labels in Python](examples/python).

### Fixed
- JavaScript client: without an address, it did not find the emulator with Node.js 18 when `localhost` is an IPv6 address first.

## 6.3.0

### Added
- The emulator checks ZPL for mistakes: unknown commands, wrong parameters, a missing `^FS` or `^XZ`, data that does not suit a barcode, and fields that do not fit on the label. The web app shows them while you type, `POST /api/check` returns them, and so does `check()` of the JavaScript client.

## 6.2.0

### Added
- Desktop: the app now has the interface of the web app, with the strip of labels, the examples, dark mode and all settings. Printers and their settings are taken over from older versions.

### Changed
- Desktop: starting the app twice shows the window that is already open.
- Desktop: labels are saved in "ZPL labels" in the documents folder, unless another folder is chosen.

## 6.1.0

### Added
- `^LL` sets the length of labels on continuous paper, which `^MNN` or `ezpl.media_type` selects. On paper with separate labels it only counts as `^LL400,Y`, like on a printer, and the emulator tells when a length does not count.
- A setting to use the size in the ZPL: with `sizeFromZpl`, each label is as wide as `^PW` and as long as `^LL` say.
- `^PW`, `^LL` and `^MN` stay for the labels after them. `~HS`, `^HH`, `ezpl.print_width` and the new `zpl.label_length` report them.

## 6.0.0

### Added
- Formats stored with `^DF` and graphics stored with `~DG` or `~DY` are kept, and later labels can recall them. `^HW` lists them, `^ID` and `^EG` delete them, and `~HS` counts the graphics. Recalling something that is not stored is reported as an error.
- `^PQ` prints copies, with `^SN` counting up and the pauses it asks for.
- Web: Examples show what each supported command does, step by step on the virtual printer. Change the ZPL and run it yourself. [docs/examples.md](docs/examples.md) has a video of each.
- Web: labels come out of the virtual printer on a strip. Every new label pushes the others down, until you tear them off. Torn off labels stay in the list.
- A JavaScript client for automated tests, in `js-client/`.
- For automated tests: `GET /api/labels/wait` waits until a label with a given text or barcode is printed, `compare` checks a label against a reference image, and `image.png` returns it as a file.
- Each label in the API lists its texts and barcodes in `fields`.
- Faults stop printing: with paper out, the head open, the printer paused and so on, labels wait and print once the fault is cleared. The web UI shows how many are waiting.
- `GET /api/status` tells how many labels are waiting and why. `POST /api/print` returns the same.
- `~PP` pauses the printer. `~JA` discards waiting labels.
- `~HS` reports the number of waiting labels.
- The printer answers `~HM`, every `~HQ` report, `^HH`, `^HW` and `! U1 getvar`, and accepts `! U1 setvar` and `! U1 do`.
- Model, firmware and serial number can be set for each printer.
- `POST /api/print` returns the printer's reply, and the web test window shows it.
- Labels are rendered offline. Set `LABELARY_URL=https://api.labelary.com` to use Labelary as before.
- The licences of all third-party software, in `licenses/` and in every image and installer. The web app serves them at `/licenses/THIRD_PARTY.txt`.
- Web: "Edit ZPL" opens the ZPL of a printed label, to change and send it again.

### Fixed
- `^B3` with a check character printed the barcode without it.
- `^B9` with 10 digits, as printers expect them, was not printed.
- `^B2` with an odd number of digits added a check digit. It now adds a 0 at the front, like a printer.
- Listing or clearing the labels of a printer that does not exist reported success. It now returns 404.
- Labels sent over TCP while another was rendering were lost or printed twice.
- Zebra driver output starting with `CT~~CD` was mistaken for base64 and corrupted.
- Status commands waited for rendering. They are now answered immediately.
- Saving settings reset the label counter and could lose the on/off state.
- Starting a printer on a busy port reported success.
- Codabar, MSI, Postnet, Planet and USPS barcodes from the label designer were generated as Code 128.
- `~HI` returned three lines of its own format instead of `model,firmware,dots per mm,memory`.
- `~HQES` always said there were errors and warnings, even when there were none.
- `~HS` had a fixed label length and fields of the wrong width.
- `~HS` reported an overheated printhead as too cold.
- Desktop: adding or removing a printer cleared every label, and closing Settings could switch a printer on or off.
- Web: saving the settings or errors undid changes made in the meantime, such as a pause with `~PP`.
- Web: the settings form replaced some label sizes and other values by its own defaults.
- Label designer: a comma or a decimal number could not be typed in some fields.
- Web: switching from the label designer to the labels and back lost the template.
- Desktop: closing the errors dialog without saving kept its changes, and the printer was off while its settings were open.
- Desktop: a printer name could contain HTML.
- Desktop: the app only looks for updates on Windows. On Linux and for the unsigned macOS app they never worked.
- A label that arrived with a pause of more than 0.1 seconds was printed in two parts. The printer now waits up to 3 seconds for its `^XZ`.
- An unknown API path never got an answer. It now returns 404.
- `DELETE /api/labels/:labelId` was missing for the first printer.
- Docker: `SAVE_LABELS` was ignored in headless mode, and `WEB_PORT` and `TCP_PORT` had no effect.
- Docker: the config volume hid newer server code after an upgrade.

### Changed
- Web: a new design. A virtual printer shows its status, with all printed labels beside it. Sending ZPL, faults and settings open beside the labels, faults apply at once, and it works on phones. The theme follows the system until you choose one.
- Only a format from `^XA` to `^XZ` with something to print becomes a label. Other commands, text and formats that only change settings are ignored. They were reported as failed labels, waited in the queue and could be saved as files.
- Fields without `^XA` or `^XZ` are not printed any more, and are reported as an error.
- The web app, desktop app and headless mode share one implementation of the printer, in `core/`.
- Saved labels are numbered after the files already in the folder, and the folder is created if it is missing.
- `~PS` ends a simulated pause for good, not only until the next restart.
- Docker: in the web image, the server is now in `/app/web/server`.
- `POST /config` ignores `isOn` and `counter`. `POST /tcp/start` returns 409 when the port cannot be opened.
- API errors are always JSON with the reason in `error`. A label that cannot be previewed returns 422 instead of 500.
- The web UI needs no internet access: its fonts are included.
- The web and desktop apps share the label designer and the list of faults, in `core/`.
- A new app icon, for the web app, the desktop app and its installers.
- Desktop: the icons are from Lucide, like in the web app. The licence of the Glyphicons did not clearly allow their use.
- All packages share one version number.
- A release is only created when every check passes and every installer was built.

### Removed
- The buffer size setting and `BUFFER_SIZE`. They never had an effect.
- The `tcp-connection` Socket.IO event, which was not documented.
- `web/docker-compose.yml`. Use the main `docker-compose.yml`, or `docker run`.

## 5.0

- Web application with a React front end, and Docker images for web and headless use.
- Several printers at once, each with its own port, settings and label history.
- Label designer.
- AppImage build for Linux.

## 4.0
* **Removed** ESC/POS support (ZPL-only emulator)
* **New** `~HQES` (Host Query Error Status) command with configurable error/warning flags
* **New** `~JA` (Cancel All) command support
* **New** `~PS` (Print Start) command support
* **Improved** `~HS` (Host Status) response with proper field structure per Zebra spec
* **New** Dedicated Errors & Warnings page for ~HQES emulation
* **Removed** Promo directory

## 3.0
* **Refactor** Reworked code
* **Fix** Bug fixes

## 2.2
* **Refactor** Reworked code
* **Upgrade** Bump dependencies

## 2.1
* **Refactor** Reworked entire app
* **Fix** Save labels
* **New** Support raw text file on save labels
* **New** Support pixels for width/height

## 2.0
* **Refactor** Reworked entire app to run in an Electron app instead of the Chrome Plugin API

## 1.6
* **Fix** PDF label export.
* **New** TCP input buffer size can be configure in settings.

## 1.5
* **New** Support to print multiple labels in one request.
* **New** Optional setting to keep tcp connection alive.
