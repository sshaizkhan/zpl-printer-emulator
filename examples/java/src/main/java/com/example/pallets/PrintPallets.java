package com.example.pallets;

import java.io.IOException;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/** Prints the labels for a delivery of several pallets. */
public final class PrintPallets {
    private static final String COMPANY_PREFIX = "4012345";

    public static void main(String[] arguments) {
        int count = arguments.length > 0 ? Integer.parseInt(arguments[0]) : 3;
        String host = arguments.length > 1 ? arguments[1] : "localhost";
        int port = arguments.length > 2 ? Integer.parseInt(arguments[2]) : 9100;
        try {
            PalletLabel label = new PalletLabel(Path.of("labels", "pallet-label.zpl"), "Nordsee Foods GmbH, Bremen");
            List<String> labels = new ArrayList<>();
            for (int number = 1; number <= count; number++) {
                String sscc = Gs1.createSscc(COMPANY_PREFIX, 5000 + number);
                LocalDate bestBefore = LocalDate.now().plusMonths(18);
                labels.add(label.create(
                    new Pallet(sscc, "14012345678908", "Tomato soup 400 ml", "L2611-A", bestBefore, 84)));
            }
            new LabelPrinter(host, port).print(labels);
            System.out.println(count + " labels sent");
        } catch (IOException | IllegalArgumentException error) {
            System.err.println("Nothing was printed: " + error.getMessage());
            System.exit(1);
        }
    }
}
