package com.example.pallets;

/** Numbers of the GS1 system, whose last digit is a check digit. */
final class Gs1 {
    private Gs1() {}

    /** The code of one pallet: 17 digits and a check digit (SSCC). */
    static String createSscc(String companyPrefix, long serial) {
        String number = String.valueOf(serial);
        int zeros = 16 - companyPrefix.length() - number.length();
        if (serial < 0 || zeros < 0) {
            throw new IllegalArgumentException("No SSCC for prefix " + companyPrefix + " and number " + serial);
        }
        String digits = "3" + companyPrefix + "0".repeat(zeros) + number;
        return digits + checkDigit(digits);
    }

    /** A wrong product number would book the pallet to another product. */
    static void requireGtin(String gtin) {
        if (!gtin.matches("[0-9]{14}")) {
            throw new IllegalArgumentException("GTIN " + gtin + " does not have 14 digits");
        }
        if (gtin.charAt(13) - '0' != checkDigit(gtin.substring(0, 13))) {
            throw new IllegalArgumentException("GTIN " + gtin + " has a wrong check digit");
        }
    }

    // From the right, the digits count 3, 1, 3, 1, ...
    private static int checkDigit(String digits) {
        int sum = 0;
        for (int i = 0; i < digits.length(); i++) {
            int digit = digits.charAt(digits.length() - 1 - i) - '0';
            sum += i % 2 == 0 ? 3 * digit : digit;
        }
        return (10 - sum % 10) % 10;
    }
}
