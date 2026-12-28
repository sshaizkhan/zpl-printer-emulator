package io.github.sshaizkhan.zplprinter;

/**
 * A text or barcode on a label, as the ZPL has it. It is not scanned from the image: use
 * {@link ZplPrinter#check} to find out whether a scanner can read a barcode.
 *
 * @param type {@code text} or the kind of barcode, such as {@code code128}, {@code ean13} or {@code qrcode}
 * @param data decoded from the ZPL, without check digits that the printer adds
 * @param x position in dots, as in {@code ^FO} or {@code ^FT}
 * @param y position in dots, as in {@code ^FO} or {@code ^FT}
 */
public record Field(String type, String data, int x, int y) {}
