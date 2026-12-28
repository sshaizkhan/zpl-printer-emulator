package io.github.sshaizkhan.zplprinter;

/**
 * Which labels to look for. A label must have both if both are given.
 *
 * @param text part of a text on the label, case-sensitive, or null for any
 * @param barcode the complete data of a barcode on the label, or null for any
 */
public record LabelFilter(String text, String barcode) {
    /** Every label. */
    public static final LabelFilter ANY = new LabelFilter(null, null);

    /** Labels with this in one of their texts. */
    public static LabelFilter text(String text) {
        return new LabelFilter(text, null);
    }

    /** Labels with a barcode that has exactly this data. */
    public static LabelFilter barcode(String barcode) {
        return new LabelFilter(null, barcode);
    }

    /** The same labels, but only those that also have this barcode. */
    public LabelFilter andBarcode(String barcode) {
        return new LabelFilter(text, barcode);
    }
}
