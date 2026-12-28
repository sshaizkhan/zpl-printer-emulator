package io.github.sshaizkhan.zplprinter;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Locale;

/** A printed label. */
public final class Label {
    private final ZplPrinter printer;
    private final Answer answer;
    private final byte[] png;

    /** A label as the HTTP API returns it. */
    record Answer(String id, String zpl, List<Field> fields, String image, String timestamp, double width, double height) {}

    private record ComparisonAnswer(
        boolean match, String size, String expectedSize, Integer differentPixels, Double differentPercent, String diff) {}

    Label(ZplPrinter printer, Answer answer) {
        this.printer = printer;
        this.answer = answer;
        png = ZplPrinter.fromDataUrl(answer.image());
    }

    public String id() {
        return answer.id();
    }

    /** The ZPL of the label, including the stored formats and graphics that it recalls. */
    public String zpl() {
        return answer.zpl();
    }

    /** The texts and barcodes, in the order of the ZPL. */
    public List<Field> fields() {
        return List.copyOf(answer.fields());
    }

    /** The data of all texts. */
    public List<String> texts() {
        return answer.fields().stream().filter(field -> field.type().equals("text")).map(Field::data).toList();
    }

    /** The data of all barcodes, as in {@link Field#data}. */
    public List<String> barcodes() {
        return answer.fields().stream().filter(field -> !field.type().equals("text")).map(Field::data).toList();
    }

    /** The image as a PNG file. */
    public byte[] png() {
        return png.clone();
    }

    /** In inches. */
    public double width() {
        return answer.width();
    }

    /** In inches. */
    public double height() {
        return answer.height();
    }

    public Instant timestamp() {
        return Instant.parse(answer.timestamp());
    }

    /** Compares with a PNG file, in which no pixel may differ. */
    public Comparison compare(byte[] reference) {
        return compare(reference, 0);
    }

    /** Compares with a PNG file. tolerance is the percentage of pixels that may differ. */
    public Comparison compare(byte[] reference, double tolerance) {
        String path = "/labels/" + id() + "/compare?tolerance=" + tolerance;
        ComparisonAnswer result = ZplPrinter.GSON.fromJson(printer.request("POST", path, reference), ComparisonAnswer.class);
        return new Comparison(result.match(), result.size(), result.expectedSize(), result.differentPixels(),
            result.differentPercent(), result.diff() == null ? null : ZplPrinter.fromDataUrl(result.diff()));
    }

    /** Throws unless the label looks exactly like the reference image, see {@link #matchReference(Path, double)}. */
    public void matchReference(Path file) {
        matchReference(file, 0);
    }

    /**
     * Throws unless the label looks like the reference image in file. The reference is created if there is none,
     * except on CI, and replaced if the environment variable UPDATE_LABELS is set. A label that looks different is
     * saved next to it as {@code *.actual.png}, with the differences in {@code *.diff.png}.
     *
     * @param tolerance the percentage of pixels that may differ
     */
    public void matchReference(Path file, double tolerance) {
        matchReference(file, tolerance, isSet("UPDATE_LABELS"), isSet("CI"));
    }

    void matchReference(Path file, double tolerance, boolean update, boolean isCi) {
        try {
            boolean exists = Files.exists(file);
            if (!exists && isCi && !update) {
                throw new ZplPrinterException(
                    "There is no reference image " + file + ". Create it by running the test locally.", null);
            }
            if (!exists || update) {
                Files.createDirectories(file.toAbsolutePath().getParent());
                Files.write(file, png);
                return;
            }

            Comparison result = compare(Files.readAllBytes(file), tolerance);
            String base = file.getFileName().toString().replaceFirst("(?i)\\.png$", "");
            Path actualFile = file.resolveSibling(base + ".actual.png");
            Path diffFile = file.resolveSibling(base + ".diff.png");
            Files.deleteIfExists(actualFile);
            Files.deleteIfExists(diffFile);
            if (result.match()) return;

            Files.write(actualFile, png);
            String problem = "it is " + result.size() + " pixels instead of " + result.expectedSize() + ", see " + actualFile;
            if (result.diff() != null) {
                Files.write(diffFile, result.diff());
                problem = String.format(Locale.ROOT, "%d pixels (%.3f%%) differ, see %s",
                    result.differentPixels(), result.differentPercent(), diffFile);
            }
            throw new ZplPrinterException("The label does not match " + file + ": " + problem, null);
        } catch (IOException error) {
            throw new ZplPrinterException("Cannot read or write the reference image " + file + ": " + error, error);
        }
    }

    @Override
    public String toString() {
        return "Label" + fields();
    }

    private static boolean isSet(String variable) {
        String value = System.getenv(variable);
        return value != null && !value.isEmpty();
    }
}
