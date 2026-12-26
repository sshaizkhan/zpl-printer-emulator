import sys
import unittest
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))

from emulator import Emulator, barcodes, texts  # noqa: E402
from shelf_labels import print_labels, read_products  # noqa: E402

PRODUCTS = read_products(HERE.parent / "products.csv")
OAT_DRINK, GRANOLA, CREME_FRAICHE = PRODUCTS


class ShelfLabels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.emulator = Emulator()
        # Labels of 50 x 30 mm at 300 dpi
        cls.port = cls.emulator.add_printer("Shelf labels", width="50", height="30", unit="3", density="12")
        cls.addClassCleanup(cls.emulator.remove_printer)

    def setUp(self):
        self.emulator.clear()

    def print(self, *products):
        print_labels(products, "localhost", self.port)
        return self.emulator.wait_for_labels(len(products))

    def test_every_product_gets_a_label(self):
        labels = self.print(*PRODUCTS)

        for label, product in zip(labels, PRODUCTS):
            self.assertIn(product["name"], texts(label))
            self.assertEqual(barcodes(label), [product["ean"][:12]])  # the printer adds the check digit

    def test_the_labels_look_as_designed(self):
        shelf, sale = self.print(OAT_DRINK, GRANOLA)

        self.emulator.assert_looks_like(shelf, HERE / "labels" / "shelf-label.png")
        self.emulator.assert_looks_like(sale, HERE / "labels" / "sale-label.png")

    def test_a_sale_shows_both_prices(self):
        [label] = self.print(GRANOLA)

        self.assertIn("€3.29", texts(label))
        self.assertIn("was €4.49", texts(label))
        self.assertIn("€6.58 per kg", texts(label))

    def test_a_name_cannot_break_the_label(self):
        [label] = self.print({**OAT_DRINK, "name": "50% ^XZ ~JA_new"})

        self.assertIn("50% ^XZ ~JA_new", texts(label))

    def test_a_long_name_fits(self):
        [label] = self.print({**OAT_DRINK, "name": "Barista Organic Oat Drink without added sugar"})

        self.assertEqual(self.emulator.check(label["zpl"]), [])

    def test_a_wrong_barcode_prints_nothing(self):
        with self.assertRaisesRegex(ValueError, "wrong check digit"):
            print_labels([OAT_DRINK, {**GRANOLA, "ean": "4012345678902"}], "localhost", self.port)

        self.assertEqual(self.emulator.labels(), [])


if __name__ == "__main__":
    unittest.main()
