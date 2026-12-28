"""Some of the tests in test_shelf_labels.py with pytest. Its fixture zpl_printer adds a printer for each test."""

from pathlib import Path

import pytest
from shelf_labels import print_labels, read_products

HERE = Path(__file__).parent
PRODUCTS = read_products(HERE.parent / "products.csv")
OAT_DRINK, GRANOLA, CREME_FRAICHE = PRODUCTS

# 50 x 30 mm at 300 dpi
pytestmark = pytest.mark.zpl_printer(width=50, height=30, unit="3", density="12")


@pytest.mark.parametrize("product", PRODUCTS, ids=lambda product: product["ean"])
def test_every_product_gets_a_label(zpl_printer, product):
    print_labels([product], zpl_printer.host, zpl_printer.port)

    label = zpl_printer.wait_for_label(text=product["name"])
    assert label.barcodes == [product["ean"][:12]]  # the printer adds the check digit


@pytest.mark.parametrize("product, file", [(OAT_DRINK, "shelf-label.png"), (GRANOLA, "sale-label.png")])
def test_the_labels_look_as_designed(zpl_printer, product, file):
    print_labels([product], zpl_printer.host, zpl_printer.port)

    zpl_printer.wait_for_label().match_reference(HERE / "labels" / file)


def test_the_label_is_printed_after_paper_is_refilled(zpl_printer):
    zpl_printer.set_faults(paper_out=True)
    print_labels([CREME_FRAICHE], zpl_printer.host, zpl_printer.port)

    zpl_printer.set_faults(paper_out=False)
    zpl_printer.wait_for_label(text="Crème Fraîche")
