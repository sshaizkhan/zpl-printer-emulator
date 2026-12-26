package com.example.pallets;

import java.time.LocalDate;

/** One pallet with cases of a single product. */
record Pallet(String sscc, String gtin, String product, String batch, LocalDate bestBefore, int cases) {
    Pallet {
        Gs1.requireGtin(gtin);
        // The barcode of a batch may hold up to 20 characters
        if (!batch.matches("[A-Za-z0-9./-]{1,20}")) {
            throw new IllegalArgumentException("Batch " + batch + " does not fit in a barcode");
        }
        if (cases < 1) throw new IllegalArgumentException("A pallet needs at least one case");
    }
}
