package io.github.sshaizkhan.zplprinter;

/**
 * A mistake in ZPL.
 *
 * @param severity {@code error}: not printed or not known, {@code warning}: probably not what was meant,
 *     {@code info}: good to know
 * @param message what is wrong
 * @param command such as {@code ^FO}, or null for text that belongs to no command
 * @param line starts at 1
 * @param column starts at 1
 */
public record Problem(String severity, String message, String command, int line, int column) {}
