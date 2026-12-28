"""Runs the client against the real server, with labels rendered offline."""

import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread
from unittest import mock

ROOT = Path(__file__).parents[2]
if not os.environ.get("TEST_INSTALLED"):
    sys.path.insert(0, str(ROOT / "python-client"))

from zpl_printer_client import Field, Status, UnreadBarcode, ZplPrinter, ZplPrinterError  # noqa: E402

HOST = "127.0.0.1"
PASSWORD = "pässword: 1 €"


def order(number):
    return f"^XA^FO20,20^A0N,40,40^FDOrder {number}^FS^FO20,80^BCN,60,N^FD{number}^FS^XZ"


def free_port():
    with socket.create_server((HOST, 0)) as server:
        return server.getsockname()[1]


def send_tcp(port, zpl):
    """Returns the reply. The printer closes the connection when it has handled the job."""
    with socket.create_connection((HOST, port), timeout=10) as client:
        client.sendall(zpl.encode())
        reply = b""
        while data := client.recv(4096):
            reply += data
        return reply


class Client(unittest.TestCase):
    @classmethod
    def start_server(cls, **variables):
        folder = tempfile.mkdtemp(prefix="zpl-client-")
        cls.addClassCleanup(shutil.rmtree, folder, ignore_errors=True)
        port = free_port()
        env = {**os.environ, "PORT": str(port), "CONFIG_DIR": folder, "PASSWORD": "", "LABELARY_URL": "", **variables}
        server = subprocess.Popen(
            ["node", str(ROOT / "web" / "server" / "index.js")], env=env, stdout=subprocess.DEVNULL
        )
        cls.addClassCleanup(server.wait)
        cls.addClassCleanup(server.kill)
        return f"http://{HOST}:{port}"

    @classmethod
    def setUpClass(cls):
        cls.url = cls.start_server()
        cls.printer = ZplPrinter(cls.url + "/").ready()
        cls.printer.configure(host=HOST, port=free_port(), width=2, height=1, keepTcpSocket=False)
        cls.printer.start()

    def setUp(self):
        self.printer.clear_faults()
        self.printer.clear()

    def test_zpl_is_printed_and_checked_as_it_is(self):
        zpl = r"^XA^FO20,20^A0N,40,40^FDRack\north\top^FS^XZ"
        self.printer.print(zpl)
        label = self.printer.wait_for_label()
        self.assertEqual((label.zpl, label.texts), (zpl, [r"Rack\north\top"]))
        self.assertEqual(self.printer.check(zpl), [])

    def test_labels_sent_over_tcp_can_be_awaited_and_read(self):
        send_tcp(self.printer.port, order(1) + order(2))
        labels = self.printer.wait_for_labels(2, text="Order")
        self.assertEqual([label.texts for label in labels], [["Order 1"], ["Order 2"]])

        label = self.printer.wait_for_label(text="Order")
        self.assertEqual((label.texts, label.barcodes, label.width, label.height), (["Order 2"], ["2"], 2, 1))
        self.assertEqual(label.fields[0], Field("text", "Order 2", 20, 20))
        self.assertEqual(label.zpl, order(2))
        self.assertEqual(struct.unpack(">II", label.png[16:24]), (406, 203))
        self.assertIsNotNone(label.timestamp.tzinfo)
        self.assertEqual([label.id for label in self.printer.labels(barcode="1")], [labels[0].id])
        self.assertNotIn("PNG", repr(label))

    def test_a_timeout_says_what_was_expected_and_what_was_printed(self):
        self.printer.print(order(7) + "^XA^FO1,1^FDx^FS")
        with self.assertRaises(ZplPrinterError) as raised:
            self.printer.wait_for_label(barcode="8", text="Order", timeout=0.05)
        self.assertEqual(raised.exception.status, 408)
        self.assertEqual(
            str(raised.exception).splitlines(),
            [
                "0 of 1 matching labels after 50 ms",
                "Expected: text 'Order' and barcode '8'",
                "Not rendered: A label without ^XZ at its end is not printed",
                "Printed:",
                "- text 'Order 7', code128 '7'",
            ],
        )

    def test_faults_hold_labels(self):
        self.printer.set_faults(paper_out=True)
        self.assertRegex(self.printer.print("~HS~HQES"), r"(?s)^\x02030,1,.*ERRORS: +1 00000000 00000001")
        self.printer.print(order(1))
        self.assertEqual(self.printer.status(), Status(1, ["zplPaperOut", "hqesMediaOut"], "paper out"))
        with self.assertRaisesRegex(
            ZplPrinterError, r"does not print: paper out\. Labels waiting: 1\nNothing was printed"
        ):
            self.printer.wait_for_label(timeout=0.05)
        self.printer.clear_faults()
        self.printer.wait_for_label(text="Order 1")
        with self.assertRaisesRegex(TypeError, "Unknown fault 'paperout'"):
            self.printer.set_faults(paperout=True)

        for fault in (
            "paused paper_out head_open ribbon_out head_too_hot motor_too_hot cutter_fault paper_jam rewind_fault"
        ).split():
            with self.subTest(fault):
                self.printer.set_faults(**{fault: True})
                self.assertNotEqual(self.printer.status().reason, "")
                self.printer.set_faults(**{fault: False})
                self.assertEqual(self.printer.status().reason, "")

    def test_a_bad_connection_only_affects_tcp(self):
        def settings():
            config = self.printer.config()
            return config["tcpDelay"], config["tcpNoReply"], config["tcpDropAfter"]

        self.printer.set_faults(delay=1.5, no_reply=True)
        self.printer.set_faults(drop_after=10)
        self.assertEqual(settings(), (1500, True, 10))
        self.assertTrue(self.printer.print("~HS").startswith("\x02030,"))
        with self.assertRaises(ConnectionError):
            send_tcp(self.printer.port, order(1))
        with self.assertRaisesRegex(ZplPrinterError, "tcpDelay must be a whole number"):
            self.printer.set_faults(delay=-1)
        self.printer.clear_faults()
        self.assertEqual(settings(), (0, False, 0))
        self.assertTrue(send_tcp(self.printer.port, "~HS").startswith(b"\x02030,"))

    def test_a_label_is_checked_against_a_reference_image(self):
        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder)
        file = folder / "references" / "order.png"

        def files():
            return sorted(item.name for item in file.parent.iterdir())

        self.printer.print(order(1) + order(2))
        one, two = self.printer.labels()

        with mock.patch.dict(os.environ, {"CI": "true"}):
            with self.assertRaisesRegex(ZplPrinterError, "no reference image"):
                one.match_reference(file)
        with mock.patch.dict(os.environ):
            os.environ.pop("CI", None)
            one.match_reference(str(file))
        self.assertEqual(file.read_bytes(), one.png)
        one.match_reference(file)

        with self.assertRaisesRegex(ZplPrinterError, r"pixels \(\d+\.\d{3}%\) differ, see .*order\.diff\.png"):
            two.match_reference(file)
        self.assertEqual(files(), ["order.actual.png", "order.diff.png", "order.png"])
        self.assertEqual((file.parent / "order.actual.png").read_bytes(), two.png)
        two.match_reference(file, tolerance=50)
        self.assertEqual(files(), ["order.png"])
        with mock.patch.dict(os.environ, {"UPDATE_LABELS": "1"}):
            two.match_reference(file)
        self.assertTrue(two.compare(file.read_bytes()).match)

        self.printer.configure(width=3)
        self.addCleanup(self.printer.configure, width=2)
        self.printer.print(order(2))
        with self.assertRaisesRegex(ZplPrinterError, "it is 609x203 pixels instead of 406x203"):
            self.printer.wait_for_label().match_reference(file)

    def print_fields(self, *fields):
        self.printer.print(f"^XA{''.join(fields)}^XZ")
        return self.printer.wait_for_label()

    def test_a_barcode_that_is_covered_does_not_match(self):
        barcode = "^FO60,20^BY2^BCN,60,N^FDPACK-42^FS"
        self.print_fields(barcode).match_barcodes(["PACK-42"])
        covered = self.print_fields(barcode, "^FO100,10^GB20,80,20^FS")
        self.assertEqual(covered.barcodes, ["PACK-42"])
        self.assertEqual(covered.scan().unread, [UnreadBarcode("code128", "PACK-42", "unreadable")])
        with self.assertRaises(ZplPrinterError) as raised:
            covered.match_barcodes(["PACK-42"])
        self.assertEqual(
            str(raised.exception).splitlines(),
            [
                "The barcodes on the label are not the expected ones",
                "Expected: any 'PACK-42'",
                "Read from the image: none",
                "In the ZPL: code128 'PACK-42'",
                "Cannot be read: code128 'PACK-42'",
            ],
        )
        with self.assertRaises(ZplPrinterError):
            covered.match_barcodes([])

    def test_an_sscc_is_compared_with_the_check_digit_that_the_printer_makes(self):
        label = self.print_fields("^FO20,20^BY2^BCN,60,N,N,N,D^FD(00)340123450000010017^FS")
        label.match_barcodes([("code128", "(00)340123450000010016")])
        with self.assertRaisesRegex(
            ZplPrinterError, r"Expected: any .*0017'\nRead from the image: code128 .*0016'\nIn the ZPL: code128 .*0017'"
        ):
            label.match_barcodes(["(00)340123450000010017"])

    def test_every_barcode_must_be_expected_as_often_as_it_is_there(self):
        label = self.print_fields(
            "^FO60,20^BY2^BCN,60,N^FDPACK-42^FS^FO60,110^BCN,60,N^FDPACK-42^FS",
            "^FO320,20^BQN,2,3^FDQA,PACK-42^FS^FO20,180^B1N,N,20,N^FD1^FS",
        )
        code, qr = ("code128", "PACK-42"), ("qrcode", "PACK-42")
        self.assertEqual([(item.type, item.data) for item in label.scan().barcodes].count(code), 2)
        label.match_barcodes([code, qr, code])
        label.match_barcodes(["PACK-42", "PACK-42", qr])
        for wrong in ([code, qr], [qr, qr, code], [code, code, qr, code], [code, code, "PACK-43"]):
            with self.assertRaisesRegex(ZplPrinterError, "that the reader does not know: code11 '1'$"):
                label.match_barcodes(wrong)

    def test_a_printer_of_its_own_does_not_share_labels_or_faults(self):
        with ZplPrinter.create(self.url, name="Own", host=HOST, port=free_port(), width=1) as own:
            own.set_faults(paused=True)
            self.printer.print(order(1))
            self.assertEqual(own.labels(), [])
            self.assertEqual(len(self.printer.labels()), 1)
            own.clear_faults()
            port = own.port
            self.assertEqual(own.config()["name"], "Own")
            own.stop()
            with self.assertRaises(ConnectionRefusedError):
                send_tcp(port, "~HS")
        with self.assertRaisesRegex(ZplPrinterError, "Printer not found") as raised:
            own.labels()
        self.assertEqual(raised.exception.status, 404)
        with self.assertRaisesRegex(TypeError, "Only a printer with an ID"):
            self.printer.remove()

    def test_only_a_created_printer_is_removed_after_a_with_statement(self):
        with ZplPrinter.create(self.url, host=HOST, port=free_port()) as own:
            with ZplPrinter(self.url, printer_id=own.printer_id) as same:
                same.clear()
            self.assertEqual(own.labels(), [])
        with self.assertRaises(ZeroDivisionError):
            with ZplPrinter.create(self.url, host=HOST, port=free_port()) as own:
                own.remove()
                raise ZeroDivisionError

    def test_a_printer_that_cannot_start_is_not_left_behind(self):
        with self.assertRaisesRegex(ZplPrinterError, "EADDRINUSE"):
            ZplPrinter.create(self.url, host=HOST, port=self.printer.port)
        self.assertEqual(len(self.printer._call("GET", "/api/printers")["printers"]), 1)

    def test_an_emulator_that_is_not_there_is_reported_by_its_address(self):
        nowhere = f"http://{HOST}:{free_port()}"
        with self.assertRaisesRegex(ZplPrinterError, f"Cannot reach the ZPL printer emulator at {nowhere}"):
            ZplPrinter(nowhere).ready(timeout=0)
        with self.assertRaisesRegex(ValueError, "must start with http"):
            ZplPrinter("localhost:4000").ready()

    def test_another_server_than_the_emulator_is_reported(self):
        class Other(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(502)
                self.end_headers()
                self.wfile.write(b"<h1>Bad gateway</h1>")

            def log_message(self, *_):
                pass

        with HTTPServer((HOST, 0), Other) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            with self.assertRaisesRegex(ZplPrinterError, r"is not a ZPL printer emulator.* returned 502\)") as raised:
                ZplPrinter(f"http://{HOST}:{server.server_port}").labels()
            self.assertEqual(raised.exception.status, 502)
            server.shutdown()

    def test_waiting_only_explains_a_timeout(self):
        with self.assertRaisesRegex(ZplPrinterError, "count must be a whole number") as raised:
            self.printer.wait_for_labels(0)
        self.assertEqual(raised.exception.status, 400)

    def test_an_emulator_that_does_not_answer_is_reported(self):
        with socket.create_server((HOST, 0)) as silent:
            printer = ZplPrinter(f"http://{HOST}:{silent.getsockname()[1]}")
            with self.assertRaisesRegex(ZplPrinterError, r"no answer after 0\.1 s"):
                printer._call("GET", "/api/config", timeout=0.1)

    def test_the_proxy_of_the_environment_is_not_used(self):
        with mock.patch.dict(os.environ, {"http_proxy": f"http://{HOST}:{free_port()}", "no_proxy": ""}):
            self.assertEqual(self.printer.labels(), [])

    def test_zpl_can_be_checked_without_printing_it(self):
        self.assertEqual(self.printer.check(order(1)), [])
        [problem] = self.printer.check("^XA^FO900,20^FDx^FS^XZ")
        self.assertEqual((problem.severity, problem.command, problem.line), ("warning", "^FD", 1))
        self.assertEqual(self.printer.labels(), [])

    def test_text_with_accents_is_sent_as_utf_8(self):
        for zpl in ("^XA^CI28^FO9,9^FDCrème €^FS^XZ", "^XA^CI28^FO9,9^FDCrème €^FS^XZ".encode()):
            self.printer.print(zpl)
            self.printer.wait_for_label(text="Crème €")
            self.printer.clear()

    def test_an_emulator_with_a_password_only_answers_a_client_that_has_it(self):
        url = self.start_server(PASSWORD=PASSWORD)
        ZplPrinter(url, password=PASSWORD).ready()
        with ZplPrinter.create(url, password=PASSWORD, host=HOST, port=free_port()) as own:
            self.assertTrue(own.print("~HS").startswith("\x02030,"))
            self.assertNotIn(PASSWORD, repr(own))
        for password, message in (("wrong", "refuses the password"), (None, "needs a password")):
            with self.assertRaisesRegex(ZplPrinterError, message) as raised:
                ZplPrinter(url, password=password).ready()
            self.assertEqual(raised.exception.status, 401)


if __name__ == "__main__":
    unittest.main()
