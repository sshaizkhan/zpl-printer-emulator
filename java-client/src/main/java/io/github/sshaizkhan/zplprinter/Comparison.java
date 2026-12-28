package io.github.sshaizkhan.zplprinter;

/**
 * How much a label differs from an image.
 *
 * @param match whether no more pixels differ than allowed
 * @param size of the label in pixels, such as {@code 812x1218}
 * @param expectedSize of the image in pixels
 * @param differentPixels null if the sizes differ
 * @param differentPercent null if the sizes differ
 * @param diff PNG with the differences in red, or null if nothing differs or the sizes do
 */
public record Comparison(
    boolean match, String size, String expectedSize, Integer differentPixels, Double differentPercent, byte[] diff) {}
