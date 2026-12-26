<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Printer commands

[All examples](../examples.md)

- [`~HS` Host Status](#host-status)
- [`~HQES` Host Query Error Status](#error-status)
- [`~HI` Host Identification](#host-identification)
- [`~HM` Host RAM Status](#memory-status)
- [`~HQ` Host Query](#host-query)
- [`^HH` Configuration Return](#configuration)
- [`^HW` Directory List](#directory-list)
- [`! U1 getvar` Get a setting](#get-setting)
- [`! U1 setvar` Change a setting, run an action](#set-setting)
- [`~WC` Configuration Label](#configuration-label)
- [`~WD` Directory Listing](#directory-label)
- [`~JA` Cancel All](#cancel-all)
- [`~PP` Programmable Pause](#pause)
- [`~PS` Print Start](#print-start)

<a id="host-status"></a>

## `~HS` Host Status

Asks whether the printer can print. It answers with three lines of values.
Your software sends it before or after a job, to tell the user that the paper is out or a label is waiting.

![Video: Send ~HS to ask the printer how it is. It answers with three lines. Every value has its fixed place. The second value is paper out. It is 0, so there is paper. Now the paper runs out, and a label is sent. The label cannot print, so it waits. Ask for the status again. Paper out is now 1, and one label is waiting. Load new paper, and the label prints by itself.](../images/examples/host-status.webp)

```zpl
~HS
```

| Part | Meaning |
|---|---|
| Paper out | Line 1, value 2. 1 when there is no paper. |
| Paused | Line 1, value 3. 1 while the printer is paused. |
| Waiting labels | Line 1, value 5. How many labels are not printed yet. |
| Head open | Line 2, value 3. 1 when the printhead is open. |
| Ribbon out | Line 2, value 4. 1 when there is no ribbon. |

<a id="error-status"></a>

## `~HQES` Host Query Error Status

Asks for all errors and warnings at once. Each one is a bit in a hexadecimal number.
It tells more than `~HS`: also warnings, such as a printhead that should be cleaned.

![Video: Send ~HQES to ask for errors and warnings. Both lines start with 0: no errors and no warnings. Open the printhead, and ask again. The number ends in 4. That stands for head open. The media runs out as well. Now it ends in 5: 4 for head open plus 1 for media out. Warnings work the same way, but they do not stop the printer. 2 stands for: clean the printhead.](../images/examples/error-status.webp)

```zpl
~HQES
```

| Part | Meaning |
|---|---|
| ERRORS | The first digit is 1 if there is any error, else 0. |
| Which errors | Add up: 1 media out, 2 ribbon out, 4 head open, 8 cutter fault, 10 printhead too hot, 20 motor too hot. |
| WARNINGS | The first digit is 1 if there is any warning, else 0. |
| Which warnings | Add up: 1 calibrate media, 2 clean printhead, 4 replace printhead, 8 media near end. |

<a id="host-identification"></a>

## `~HI` Host Identification

Asks which printer this is: its model, firmware, resolution and memory.
Software uses it to find out how many dots per millimetre a label must be drawn with.

![Video: Send ~HI to ask the printer what it is. First come the model and the firmware. Then the resolution in dots per millimetre, and the memory. Does your software expect a certain printer? Set that model in the settings. The emulator now says that it is a ZT411.](../images/examples/host-identification.webp)

```zpl
~HI
```

| Part | Meaning |
|---|---|
| Model | Set it in the settings of the printer. |
| Firmware | Set it in the settings too. |
| Dots per millimetre | 6, 8, 12 or 24. 8 is the same as 203 dpi. |
| Memory | The installed RAM. |

<a id="memory-status"></a>

## `~HM` Host RAM Status

Asks how much memory the printer has, in kilobytes.
Check it before you send large graphics or fonts to a printer.

![Video: Send ~HM to ask for the memory of the printer. The first number is the installed memory: 8192 KB. The second is the most that can be free. The third is what is free now. Your graphics must fit into it. The emulator stores nothing between labels, so these numbers stay the same.](../images/examples/memory-status.webp)

```zpl
~HM
```

| Part | Meaning |
|---|---|
| Installed | All the RAM in the printer. |
| Most available | What is free when nothing is stored. |
| Available now | What is free at the moment. |

<a id="host-query"></a>

## `~HQ` Host Query

Asks for a report. Two letters after `~HQ` say which one.
Read the serial number to tell printers apart, or the odometer to plan maintenance.

![Video: ~HQSN asks for the serial number. ~HQOD asks for the odometer: how many inches have been printed. Print a label, and look at the odometer again. It went up by the length of the label. ~HQPP tells a computer which driver fits. These are the other reports. Try them yourself.](../images/examples/host-query.webp)

```zpl
~HQSN
```

| Part | Meaning |
|---|---|
| ~HQSN | Serial number |
| ~HQOD | Odometer: how much has been printed |
| ~HQPP | Plug and Play: manufacturer, language and model |
| ~HQHA | Hardware (MAC) address |
| ~HQMA | Maintenance alert settings |
| ~HQMI | Maintenance alert messages |
| ~HQPH | Printhead life |
| ~HQJT | Printhead test results |
| ~HQUI | USB information |

<a id="configuration"></a>

## `^HH` Configuration Return

Asks for all settings of the printer, as readable text.
Compare two printers, or see why a label prints too light or too wide.

![Video: Send ^HH between ^XA and ^XZ. Every line has a value on the left and its name on the right. This is the size of the label, in dots. The darkness is 10. Change it to 20. Ask for the configuration again. The new darkness is there. Set it back to 10.](../images/examples/configuration.webp)

```zpl
^XA^HH^XZ
```

| Part | Meaning |
|---|---|
| ^XA ... ^XZ | `^HH` starts with a caret, so it goes between `^XA` and `^XZ`. |
| Darkness | From 0 to 30. Higher prints darker. |
| Print width | In dots. 812 dots are 4 inches at 8 dots per mm. |
| Label length | In dots too. |

<a id="directory-list"></a>

## `^HW` Directory List

Asks which files are stored on a drive of the printer.
Check whether a font or a logo is there before a label uses it.

![Video: ^HWE:*.* asks for all files on drive E. There is one file: a font of 169188 bytes. The last line tells how much space is free. Now store a small graphic in the RAM, drive R. Look for graphics there. BOX.GRF is in the list, with its 8 bytes.](../images/examples/directory-list.webp)

```zpl
^XA^HWE:*.*^XZ
```

| Part | Meaning |
|---|---|
| Drive | `E:` flash, `R:` RAM, `B:` and `A:` memory cards, `Z:` built in. |
| Files | `*.*` is every file, `*.GRF` every graphic, `*.FNT` every font. |
| Found file | Name, type and size in bytes. |
| Stored file | What `~DG` or `^DF` has stored is listed too. |
| Free space | What is left on this drive. |

<a id="get-setting"></a>

## `! U1 getvar` Get a setting

Asks for one setting by its name. The value comes back in quotes.
It is easier to read by software than `~HS` or `^HH`, because you get just one value.

![Video: Ask for the print width by its name. The answer is the width in dots, in quotes. Important: end the command with a new line. Is the printhead closed? Open the printhead, and ask again. A name that does not exist returns a question mark.](../images/examples/get-setting.webp)

```zpl
! U1 getvar "ezpl.print_width"
```

| Part | Meaning |
|---|---|
| Name | In quotes, such as `"ezpl.print_width"`. |
| New line | The command must end with a new line or a space. Without it, nothing happens. |
| "?" | The printer does not know this setting. |

<a id="set-setting"></a>

## `! U1 setvar` Change a setting, run an action

`setvar` changes one setting, and `do` runs an action. Neither sends a reply.
Set up a printer from a script, or pause it without ZPL.

![Video: Set the print speed to 6 inches per second. There is no reply, so ask for the value. It is 6 now. Set it back to 4. do runs an action. This one pauses the printer. A label has to wait now. This action lets it print.](../images/examples/set-setting.webp)

```zpl
! U1 setvar "media.speed" "6"
```

| Part | Meaning |
|---|---|
| setvar | The name of the setting, then its new value. It is kept until the printer restarts. |
| do | The name of the action, then its value. The value can be empty, but it must be there. |
| New line | The command must end with a new line or a space. |

<a id="configuration-label"></a>

## `~WC` Configuration Label

Makes a real printer print its settings on a label. The emulator sends a sample as a reply.
Test that your software can send it. To read the settings of the emulator, use `^HH`.

![Video: A real printer prints its settings when it gets ~WC. The emulator prints nothing. It replies with sample settings. They are written as ZPL: the speed, the darkness and the label home. For the settings of this printer, use ^HH instead.](../images/examples/configuration-label.webp)

```zpl
~WC
```

| Part | Meaning |
|---|---|
| Sample | The reply is always the same, whatever the settings are. |
| ^PR | Print speed |
| ^MD | Darkness |
| ^LH | Label home: where positions are counted from |

<a id="directory-label"></a>

## `~WD` Directory Listing

Makes a real printer print a list of its files. The emulator sends a sample as a reply.
Test that your software can send it. To look for files in the emulator, use `^HW`.

![Video: A real printer prints a list of its files when it gets ~WD. The emulator prints nothing. It replies with a sample list. Each line has the drive, the name and the type of a file. After the comma comes its size in bytes. To ask for real files, use ^HW instead.](../images/examples/directory-label.webp)

```zpl
~WD
```

| Part | Meaning |
|---|---|
| Sample | The reply is always the same. These files do not exist. |
| File | Drive, name and type. `R:` is the RAM, and GRF is a graphic. |
| Size | In bytes. |

<a id="cancel-all"></a>

## `~JA` Cancel All

Throws away all labels that are waiting to be printed.
Someone sent a wrong job, or the same job too often, while the printer was stopped.

![Video: The paper is out, and three labels are sent. The display of the printer counts them: three labels are waiting. They are wrong, so cancel them with ~JA. Nothing is waiting any more, but the paper is still out. Load paper. The cancelled labels do not print. A new label prints as usual.](../images/examples/cancel-all.webp)

```zpl
~JA
```

| Part | Meaning |
|---|---|
| Waiting labels | All of them are discarded. They do not print later. |
| Printed labels | They stay as they are. |
| Faults and pause | They do not change. A paused printer stays paused. |

<a id="pause"></a>

## `~PP` Programmable Pause

Pauses the printer. Labels wait until `~PS`.
Collect labels first, and print them when someone is at the printer.

![Video: A label prints right away. Now send ~PP. The display says that the printer is paused. Send two more labels. They do not print. The display shows that two labels are waiting. ~PS ends the pause, and both labels print.](../images/examples/pause.webp)

```zpl
~PP
```

| Part | Meaning |
|---|---|
| ~PP | Pauses the printer, after the label that is being printed. |
| ~PS | Ends the pause. All waiting labels print, in the order they were sent. |
| ~HS | Line 1, value 3 is 1 during a pause. |

<a id="print-start"></a>

## `~PS` Print Start

Ends a pause, and prints the labels that are waiting.
Use it after `~PP`, or when someone paused the printer.

![Video: The printer is paused, and a label is waiting. ~PS starts printing again. This time the paper is out. Send ~PS again. It does not help: ~PS ends a pause, but it cannot load paper. Once there is paper, the label prints.](../images/examples/print-start.webp)

```zpl
~PS
```

| Part | Meaning |
|---|---|
| Pause | `~PS` ends it, also if you paused the printer in the Faults panel. |
| Faults | Paper out, head open and so on stay. Someone has to go to the printer. |
