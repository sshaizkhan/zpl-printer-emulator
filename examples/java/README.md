# Pallet labels in Java

Prints the labels for a delivery of several pallets, with GS1-128 barcodes that a warehouse scans at the door. The application only needs Java 17 or later, and its tests JUnit and the [Java client](../../java-client/README.md) of the emulator.

<img src="src/test/labels/pallet-label.png" width="320" alt="Pallet label with product, batch, best before date and three GS1-128 barcodes">

| File | Content |
|---|---|
| [`labels/pallet-label.zpl`](labels/pallet-label.zpl) | The layout, with placeholders such as `{{batch}}` |
| [`Gs1.java`](src/main/java/com/example/pallets/Gs1.java) | Makes the SSCC code of a pallet, and checks product numbers |
| [`PalletLabel.java`](src/main/java/com/example/pallets/PalletLabel.java) | Fills in the layout |
| [`LabelPrinter.java`](src/main/java/com/example/pallets/LabelPrinter.java) | Asks the printer with `~HS` whether it is ready, and prints |
| [`PalletLabelTest.java`](src/test/java/com/example/pallets/PalletLabelTest.java) | Tests with a virtual printer |
| [`.github/workflows/labels.yaml`](.github/workflows/labels.yaml) | Runs the tests and attaches the labels on GitHub |

## Try it

[Start the emulator](../../README.md#quick-start) and switch its printer on with the power button. Then print the labels of three pallets in this folder:

```bash
mvn -q compile exec:java -Dexec.mainClass=com.example.pallets.PrintPallets -Dexec.args="3"
```

Simulate paper out in the Faults panel and print again: nothing is printed, and the application says why.

## Run the tests

Install the client once. If you copy this folder, use the path of your copy of the emulator's `java-client`:

```bash
mvn install -DskipTests -f ../../java-client
```

The emulator must be running. The tests add a printer of their own:

```bash
mvn test
```

After you change the layout, look at the new label and accept it:

```bash
UPDATE_LABELS=1 mvn test
```
