<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Postal barcodes

[All examples](../examples.md)

- [`^BZ` POSTNET, Planet and USPS Intelligent Mail](#postal)
- [`^B5` Planet](#planet)

<a id="postal"></a>

## `^BZ` POSTNET, Planet and USPS Intelligent Mail

The barcodes of the US Postal Service.
Use Intelligent Mail for letters in the USA. The other two are no longer used.

![Video: Kind 0 is POSTNET, here with a ZIP+4 code. Kind 1 is Planet: long and short bars change places. Kind 3 is Intelligent Mail. It takes 20 digits, and the ZIP code after them. Make it higher.](../images/examples/postal.webp)

```zpl
^XA
^FO60,80^BY3
^BZN,60,Y,N,0
^FD100011234^FS
^XZ
```

Format: `^BZo,h,f,g,t`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the long bars in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| t | Kind: `0` POSTNET, `1` Planet, `3` Intelligent Mail. |

<a id="planet"></a>

## `^B5` Planet

An old barcode of the US Postal Service to track letters.
Only for old systems. For letters today, use `^BZ` with Intelligent Mail.

![Video: A Planet barcode with 11 digits. Make it higher. Y prints the digits below.](../images/examples/planet.webp)

```zpl
^XA
^FO60,80^BY3
^B5N,60
^FD12345678901^FS
^XZ
```

Format: `^B5o,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the long bars in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | 11 or 13 digits. The printer adds a check digit. |
