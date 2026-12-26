"""Prints the price labels of a supermarket shelf from a price list.

Usage: python shelf_labels.py products.csv --host localhost --port 9100
"""

import argparse
import csv
import re
import socket
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

LABELS = Path(__file__).parent / "labels"


def check_ean(ean):
    """A wrong number would print a barcode that the till does not know."""
    if not re.fullmatch(r"[0-9]{13}", ean):
        raise ValueError(f"EAN {ean} does not have 13 digits")
    total = sum(int(digit) * (3 if index % 2 else 1) for index, digit in enumerate(ean[:12]))
    if int(ean[12]) != -total % 10:
        raise ValueError(f"EAN {ean} has a wrong check digit")


def escape(text):
    """^ and ~ start a command, and _ starts a character code after ^FH."""
    return re.sub(r"[\^~_]", lambda match: f"_{ord(match[0]):02X}", text)


def format_price(price):
    return f"€{price.quantize(Decimal('0.01'), ROUND_HALF_UP)}"


def create_label(product):
    """The ZPL that fills in one of the layouts in the folder labels."""
    check_ean(product["ean"])
    price = Decimal(product["price"])
    sale_price = Decimal(product["sale_price"]) if product["sale_price"] else None
    current = sale_price if sale_price is not None else price
    fields = {
        1: escape(product["name"]),
        2: escape(product["size"]),
        3: product["ean"][:12],  # the printer adds the check digit
        4: format_price(current),
        5: f"{format_price(current / Decimal(product['amount']))} per {product['unit']}",
    }
    if sale_price is not None:
        fields[6] = f"was {format_price(price)}"
    layout = "SHELF" if sale_price is None else "SALE"
    data = "".join(f"^FN{number}^FH^FD{text}^FS\n" for number, text in fields.items())
    return f"^XA\n^XFE:{layout}.ZPL^FS\n^CI28\n{data}^XZ\n"


def create_job(products):
    """The layouts, and a label for each product. A wrong product raises an error before anything is printed."""
    labels = [create_label(product) for product in products]
    layouts = [file.read_text("utf-8") for file in sorted(LABELS.glob("*.zpl"))]
    return "".join(layouts + labels)


def read_products(file):
    with open(file, newline="", encoding="utf-8") as lines:
        return list(csv.DictReader(lines))


def print_labels(products, host, port):
    job = create_job(products)
    with socket.create_connection((host, port), timeout=5) as printer:
        printer.sendall(job.encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description="Print price labels from a price list")
    parser.add_argument("products", help="CSV file, see products.csv")
    parser.add_argument("--host", default="localhost")
    parser.add_argument("--port", type=int, default=9100)
    options = parser.parse_args()
    try:
        products = read_products(options.products)
        print_labels(products, options.host, options.port)
    except (OSError, ValueError) as error:
        sys.exit(f"Nothing was printed: {error}")
    print(f"{len(products)} labels sent")


if __name__ == "__main__":
    main()
