package io.github.sshaizkhan.zplprinter;

import java.util.List;

/**
 * How many labels a fault holds, and which one.
 *
 * @param waiting labels and copies that are not printed yet
 * @param heldBy the settings that stop the printer, such as {@code zplPaperOut}
 * @param reason the same in words, empty if the printer prints
 */
public record Status(int waiting, List<String> heldBy, String reason) {}
