import sys
import unittest
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))

from shelf_labels import print_labels, read_products  # noqa: E402
from zpl_printer_client import ZplPrinter  # noqa: E402

PRODUCTS = read_products(HERE.parent / "products.csv")
OAT_DRINK, GRANOLA, CREME_FRAICHE = PRODUCTS


class ShelfLabels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # A printer of its own, so that other tests do not see its labels: 50 x 30 mm at 300 dpi
        cls.printer = ZplPrinter.create(name="Shelf labels", width=50, height=30, unit="3", density="12")
        cls.addClassCleanup(cls.printer.remove)
        cls.port = cls.printer.port

    def setUp(self):
        self.printer.clear()

    def print(self, *products):
        print_labels(products, "localhost", self.port)
        return self.printer.wait_for_labels(len(products))

    def test_every_product_gets_a_label(self):
        labels = self.print(*PRODUCTS)

        for label, product in zip(labels, PRODUCTS):
            self.assertIn(product["name"], label.texts)
            self.assertEqual(label.barcodes, [product["ean"][:12]])  # the printer adds the check digit
            label.match_barcodes([("ean13", product["ean"])])  # what a scanner reads

    def test_the_labels_look_as_designed(self):
        shelf, sale = self.print(OAT_DRINK, GRANOLA)

        shelf.match_reference(HERE / "labels" / "shelf-label.png")
        sale.match_reference(HERE / "labels" / "sale-label.png")

    def test_a_sale_shows_both_prices(self):
        [label] = self.print(GRANOLA)

        self.assertIn("€3.29", label.texts)
        self.assertIn("was €4.49", label.texts)
        self.assertIn("€6.58 per kg", label.texts)

    def test_a_name_cannot_break_the_label(self):
        [label] = self.print({**OAT_DRINK, "name": "50% ^XZ ~JA_new"})

        self.assertIn("50% ^XZ ~JA_new", label.texts)

    def test_a_long_name_fits(self):
        [label] = self.print({**OAT_DRINK, "name": "Barista Organic Oat Drink without added sugar"})

        self.assertEqual(self.printer.check(label.zpl), [])

    def test_a_wrong_barcode_prints_nothing(self):
        with self.assertRaisesRegex(ValueError, "wrong check digit"):
            print_labels([OAT_DRINK, {**GRANOLA, "ean": "4012345678902"}], "localhost", self.port)

        self.assertEqual(self.printer.labels(), [])


if __name__ == "__main__":
    unittest.main()
