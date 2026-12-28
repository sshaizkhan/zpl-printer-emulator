package com.example.pallets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.github.sshaizkhan.zplprinter.Fault;
import io.github.sshaizkhan.zplprinter.Label;
import io.github.sshaizkhan.zplprinter.Settings;
import io.github.sshaizkhan.zplprinter.Settings.Unit;
import io.github.sshaizkhan.zplprinter.ZplPrinter;
import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PalletLabelTest {
    private static final Pallet SOUP = new Pallet(
        Gs1.createSscc("4012345", 5001), "14012345678908", "Tomato soup 400 ml", "L2611-A", LocalDate.of(2028, 5, 31), 84);

    private static ZplPrinter emulator;
    private static LabelPrinter printer;
    private static PalletLabel label;

    @BeforeAll
    static void start() throws IOException {
        emulator = ZplPrinter.create(
            "http://localhost:4000", new Settings().name("Pallets").size(4, 6, Unit.INCHES));
        printer = new LabelPrinter("localhost", emulator.port());
        label = new PalletLabel(Path.of("labels", "pallet-label.zpl"), "Nordsee Foods GmbH, Bremen");
    }

    @AfterAll
    static void remove() {
        if (emulator != null) emulator.close();
    }

    @BeforeEach
    void reset() {
        emulator.setFault(Fault.PAPER_OUT, false);
        emulator.clear();
    }

    private static List<Label> print(Pallet... pallets) throws IOException {
        printer.print(List.of(pallets).stream().map(label::create).toList());
        return emulator.waitForLabels(pallets.length);
    }

    private static Pallet named(String product) {
        return new Pallet(SOUP.sscc(), SOUP.gtin(), product, SOUP.batch(), SOUP.bestBefore(), SOUP.cases());
    }

    @Test
    void theLabelLooksAsDesigned() throws IOException {
        print(SOUP).get(0).matchReference(Path.of("src", "test", "labels", "pallet-label.png"));
    }

    @Test
    void theBarcodesHoldWhatTheScannersExpect() throws IOException {
        List<String> barcodes = print(SOUP).get(0).barcodes();
        assertEquals(List.of("(02)14012345678908(15)280531(37)84", "(10)L2611-A", "(00)340123450000050012"), barcodes);
    }

    @Test
    void everyPalletHasACodeOfItsOwn() throws IOException {
        Pallet second = new Pallet(Gs1.createSscc("4012345", 5002), SOUP.gtin(), "Pea soup 400 ml", "L2612", SOUP.bestBefore(), 7);
        List<Label> labels = print(SOUP, second);

        assertTrue(labels.get(0).texts().contains("340123450000050012"));
        assertTrue(labels.get(1).texts().contains("340123450000050029"));
        assertTrue(labels.get(1).barcodes().get(0).endsWith("(37)07"));
    }

    @Test
    void aLongNameFits() throws IOException {
        Label printed = print(named("Organic cream of tomato soup with basil, 12 x 400 ml")).get(0);
        assertEquals(List.of(), emulator.check(printed.zpl()));
    }

    @Test
    void aNameCannotBreakTheLabel() throws IOException {
        assertTrue(print(named("Soup ^XZ ~JA_new $1")).get(0).texts().contains("Soup ^XZ ~JA_new $1"));
    }

    @Test
    void nothingIsPrintedWithoutPaper() {
        emulator.setFault(Fault.PAPER_OUT, true);
        IOException error = assertThrows(IOException.class, () -> print(SOUP));
        assertEquals("The printer is not ready: no paper", error.getMessage());
        emulator.setFault(Fault.PAPER_OUT, false);
        assertEquals(List.of(), emulator.labels());
    }

    @Test
    void aPrinterThatIsSwitchedOffIsReported() {
        emulator.stop();
        try {
            assertThrows(IOException.class, () -> print(SOUP));
        } finally {
            emulator.start();
        }
    }

    @Test
    void aWrongProductNumberIsRefused() {
        assertThrows(IllegalArgumentException.class, () -> new Pallet(
            SOUP.sscc(), "14012345678901", "Tomato soup", "L1", SOUP.bestBefore(), 84));
    }
}
