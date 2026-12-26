# Food labels in PHP

Prints 60 x 40 mm labels for the products of a café, with the ingredients, the allergens and a use-by date. The tests check every product of the menu, so a text that is too long for the label is found before it is printed. It needs PHP 8.2 or later and Composer.

<img src="test/labels/food-label.png" width="320" alt="Food label with ingredients, allergens, use-by date and price">

| File | Content |
|---|---|
| [`menu.json`](menu.json) | The products. Allergens are between asterisks |
| [`labels/food-label.zpl`](labels/food-label.zpl) | The layout, with placeholders such as `{{name}}` |
| [`src/FoodLabel.php`](src/FoodLabel.php) | Fills in the layout, and highlights the allergens |
| [`src/LabelPrinter.php`](src/LabelPrinter.php) | Asks the printer with `~HS` whether it is ready, and prints |
| [`test/Emulator.php`](test/Emulator.php) | The calls of the HTTP API that the tests need, to copy into your project |
| [`test/FoodLabelTest.php`](test/FoodLabelTest.php) | Tests with a virtual printer |
| [`.github/workflows/labels.yaml`](.github/workflows/labels.yaml) | Runs the tests and attaches the labels on GitHub |

## Try it

[Start the emulator](../../README.md#quick-start), set 60 x 40 mm in its settings, and switch it on with the power button. Install the dependencies in this folder:

```bash
composer install
```

Then print two labels:

```bash
php bin/print.php chicken-pesto 2
```

## Run the tests

The emulator must be running. The tests add a printer of their own, and talk to the emulator over its [HTTP API](../../docs/api.md):

```bash
composer test
```

After you change the layout, look at the new label and accept it:

```bash
UPDATE_LABELS=1 composer test
```
