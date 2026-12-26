package com.example.pallets;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Fills in labels/pallet-label.zpl. */
final class PalletLabel {
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{\\{(\\w+)}}");
    private static final DateTimeFormatter BARCODE_DATE = DateTimeFormatter.ofPattern("yyMMdd");

    private final String template;
    private final String sender;

    PalletLabel(Path template, String sender) throws IOException {
        this.template = Files.readString(template);
        this.sender = sender;
    }

    String create(Pallet pallet) {
        String cases = String.valueOf(pallet.cases());
        Map<String, String> values = Map.of(
            "sender", sender,
            "product", pallet.product(),
            "sscc", pallet.sscc(),
            "gtin", pallet.gtin(),
            "batch", pallet.batch(),
            "bestBefore", pallet.bestBefore().toString(),
            "bestBeforeCode", BARCODE_DATE.format(pallet.bestBefore()),
            "cases", cases,
            "casesCode", cases.length() % 2 == 0 ? cases : "0" + cases); // pairs of digits make a shorter barcode
        return PLACEHOLDER.matcher(template)
            .replaceAll(match -> Matcher.quoteReplacement(escape(values.get(match.group(1)))));
    }

    /** ^ and ~ start a command, and _ starts a character code after ^FH. */
    private static String escape(String text) {
        return text.replace("_", "_5F").replace("^", "_5E").replace("~", "_7E");
    }
}
