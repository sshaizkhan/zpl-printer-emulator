"""Runs pytest with the plugin against the real server, on tests that are written to a temporary folder."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.util import find_spec
from pathlib import Path

from emulator import HOST, PASSWORD, ROOT, EmulatorTestCase, free_port, order
from zpl_printer_client import ZplPrinter

NEEDED = ("pytest", "xdist", "pytest_timeout")

# New printers count up from port 9100, which can be in use on the machine that runs these tests
OWN_PORT = f"""
import sys
import pytest
sys.path.insert(0, {str(Path(__file__).parent)!r})
from emulator import HOST, free_port

@pytest.fixture(autouse=True)
def own_port(request):
    if not request.config.getoption("--zpl-attach"):
        request.node.add_marker(pytest.mark.zpl_printer(host=HOST, port=free_port(), keepTcpSocket=False))
"""
IMPORTS = """
import pytest
from emulator import order, send_tcp
from zpl_printer_client import ZplPrinter, ZplPrinterError
"""


@unittest.skipUnless(all(map(find_spec, NEEDED)), "needs pytest, pytest-xdist and pytest-timeout")
class PytestPlugin(EmulatorTestCase):
    @classmethod
    def setUpClass(cls):
        cls.url = cls.start_server()
        cls.first = ZplPrinter(cls.url).ready()
        cls.first.configure(host=HOST, port=free_port(), width=2, height=1, keepTcpSocket=False)

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="zpl-pytest-"))
        self.addCleanup(shutil.rmtree, self.folder)
        (self.folder / "pytest.ini").write_text("[pytest]\n")
        (self.folder / "conftest.py").write_text(OWN_PORT, "utf-8")

    def pytest(self, tests, *options, **variables):
        """Returns how many tests ended in which way, and the output."""
        (self.folder / "test_labels.py").write_text(IMPORTS + tests, "utf-8")
        env = {**os.environ, "ZPL_PRINTER_URL": self.url, "PYTHONDONTWRITEBYTECODE": "1", **variables}
        for name in ("PYTEST_ADDOPTS", "CI", "UPDATE_LABELS"):
            env.pop(name, None)
        if not os.environ.get("TEST_INSTALLED"):  # the entry point is only there after an installation
            env.update(PYTEST_DISABLE_PLUGIN_AUTOLOAD="1", PYTHONPATH=str(ROOT / "python-client"))
            plugins = ("zpl_printer_client.pytest_plugin", "xdist.plugin", "pytest_timeout")
            options = (*options, *(f"-p{plugin}" for plugin in plugins))
        run = subprocess.run(
            [sys.executable, "-m", "pytest", "--color=no", *options],
            cwd=self.folder,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            encoding="utf-8",
            errors="replace",
            timeout=120,
        )
        summary = run.stdout.rstrip().splitlines()[-1]
        return {name.rstrip("s"): int(count) for count, name in re.findall(r"(\d+) ([a-z]+)", summary)}, run.stdout

    def printers(self):
        return self.first._call("GET", "/api/printers")["printers"]

    def assert_only_the_first_printer_is_left(self):
        self.assertEqual(len(self.printers()), 1)

    def test_each_test_has_a_printer_with_the_settings_of_its_markers(self):
        outcomes, output = self.pytest("""
pytestmark = pytest.mark.zpl_printer(width=3, height=1)

def test_module(zpl_printer):
    send_tcp(zpl_printer.port, order(1))
    label = zpl_printer.wait_for_label(text="Order 1")
    assert (zpl_printer.host, label.width, label.height) == ("127.0.0.1", 3, 1)
    assert zpl_printer.config()["name"] == "test_module"

@pytest.mark.zpl_printer(width=2)
def test_closest(zpl_printer):
    assert zpl_printer.labels() == []
    zpl_printer.print(order(2))
    label = zpl_printer.wait_for_label()
    assert (label.width, label.height) == (2, 1)
""")
        self.assertEqual(outcomes, {"passed": 2}, output)
        self.assert_only_the_first_printer_is_left()

    def test_the_printer_is_removed_however_a_test_ends(self):
        outcomes, output = self.pytest("""
import socket

@pytest.fixture
def broken(zpl_printer):
    raise RuntimeError("broken setup")

@pytest.fixture
def broken_end(zpl_printer):
    yield
    raise RuntimeError("broken end")

def test_setup(broken):
    pass

def test_end(broken_end):
    pass

def test_skip(zpl_printer):
    pytest.skip()

def test_failure(zpl_printer):
    zpl_printer.set_faults(paper_out=True, delay=60)
    zpl_printer.print(order(1))
    with socket.create_connection((zpl_printer.host, zpl_printer.port)) as client:
        client.sendall(order(2).encode())
    assert False

@pytest.mark.timeout(3, method="signal")  # with some room for the setup on a slow machine
def test_timeout(zpl_printer):
    zpl_printer.wait_for_label(timeout=30)

@pytest.mark.zpl_printer(port=0)
def test_settings(zpl_printer):
    pass

def test_clean(zpl_printer):
    assert zpl_printer.labels() == []
    assert (zpl_printer.status().waiting, zpl_printer.status().reason) == (0, "")
    zpl_printer.print(order(3))
    zpl_printer.wait_for_label(text="Order 3")
""")
        self.assertEqual(outcomes, {"failed": 2, "passed": 2, "skipped": 1, "error": 3}, output)
        self.assertIn("port must be a whole number", output)
        self.assert_only_the_first_printer_is_left()

    def test_parallel_workers_have_printers_of_their_own(self):
        outcomes, output = self.pytest(
            """
import time

@pytest.fixture(scope="session")
def meet(tmp_path_factory, worker_id):
    '''Waits until all workers are here, so that their tests do run at the same time.'''
    folder = tmp_path_factory.getbasetemp().parent
    def meet(name):
        (folder / f"{name}-{worker_id}").touch()
        end = time.monotonic() + 60
        while len(list(folder.glob(f"{name}-*"))) < 3:
            assert time.monotonic() < end
            time.sleep(0.01)
    return meet

@pytest.mark.parametrize("number", range(3))
def test_parallel(zpl_printer, meet, number):
    meet("ready")
    send_tcp(zpl_printer.port, order(number))
    zpl_printer.wait_for_label()
    meet("printed")
    assert [label.texts for label in zpl_printer.labels()] == [[f"Order {number}"]]
    meet("done")
""",
            "-n3",
            "--maxschedchunk=1",
        )
        self.assertEqual(outcomes, {"passed": 3}, output)
        self.assert_only_the_first_printer_is_left()

    def test_a_failure_leaves_the_labels_and_a_status_without_their_data(self):
        tests = """
from pathlib import Path

def test_failure(zpl_printer, monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    zpl_printer.print(order(41))
    zpl_printer.wait_for_label().match_reference(tmp_path / "order.png")
    zpl_printer.print(order(42))
    zpl_printer.set_faults(paper_out=True)
    zpl_printer.print(order(43))
    zpl_printer.labels()[1].match_reference(tmp_path / "order.png")

@pytest.mark.xfail
def test_known(zpl_printer):
    assert False

def test_clean(zpl_printer):
    assert zpl_printer.labels() == []
"""
        ended = {"failed": 1, "xfailed": 1, "passed": 1}
        artifacts = self.folder / "artifacts"

        outcomes, output = self.pytest(tests)
        self.assertEqual(outcomes, ended, output)
        self.assertFalse(artifacts.exists())

        outcomes, output = self.pytest(tests, "--zpl-artifacts=artifacts")
        self.assertEqual(outcomes, ended, output)
        [folder] = artifacts.iterdir()
        self.assertIn(f"Saved in {folder}", output)
        self.assertRegex(folder.name, r"^test_labels\.py-test_failure-[0-9a-f]{8}$")
        files = sorted(file.name for file in folder.iterdir())
        self.assertEqual(files, ["diff.png", "label-1.png", "label-2.png", "status.json"])
        for file in folder.glob("*.png"):
            self.assertTrue(file.read_bytes().startswith(b"\x89PNG"), file)
        text = (folder / "status.json").read_text("utf-8")
        status = json.loads(text)
        self.assertEqual((status["printed"], status["waiting"], status["reason"]), (2, 1, "paper out"))
        self.assertNotIn("Order", text)
        self.assertNotIn("path", status["settings"])

        self.pytest(tests, "--zpl-artifacts=artifacts", "--zpl-artifacts-zpl", "-n2")
        self.assertEqual((folder / "label-2.zpl").read_text("utf-8"), order(42))
        self.assertEqual(list(artifacts.iterdir()), [folder])

    def test_an_existing_printer_is_emptied_before_and_after_each_test_and_stays(self):
        self.addCleanup(self.first.configure, sizeFromZpl=False)
        self.addCleanup(self.first.stop)
        self.addCleanup(self.first.clear)
        saved = self.folder / "saved"
        self.first.configure(saveLabels=True, path=str(saved), filetype="3", sizeFromZpl=True)
        self.addCleanup(self.first.configure, saveLabels=False)
        self.first.start()
        before = self.first.config()
        self.first.print(order(1))
        self.first.set_faults(paper_out=True, no_reply=True)
        self.first.configure(hqesMediaNearEnd=True)
        self.first.print(order(2))
        self.first.print("^XA^FO9,9^FDPaused^FS^PQ4,1^XZ^XA^CT+^XZ")  # ~ is only text from here on

        outcomes, output = self.pytest(
            """
def assert_empty(printer):
    assert printer.labels() == []
    assert (printer.status().waiting, printer.status().reason) == (0, "")
    assert not printer.config()["tcpNoReply"] and not printer.config()["hqesMediaNearEnd"]

@pytest.mark.zpl_printer(width=3)
def test_failure(zpl_printer):
    assert_empty(zpl_printer)
    assert zpl_printer.port == int(zpl_printer.config()["port"])
    send_tcp(zpl_printer.port, order(1))
    assert zpl_printer.wait_for_label().width == 3
    zpl_printer.set_faults(head_open=True, drop_after=5)
    zpl_printer.print(order(2))
    zpl_printer.stop()
    assert False

def test_clean(zpl_printer):
    assert_empty(zpl_printer)
    assert zpl_printer.config()["width"] == 2
    send_tcp(zpl_printer.port, order(3))
    zpl_printer.wait_for_label(text="Order 3")
""",
            "--zpl-attach=printer-1",
        )
        self.assertEqual(outcomes, {"failed": 1, "passed": 1}, output)
        self.assertEqual({**self.first.config(), "counter": 0}, {**before, "counter": 0})
        self.assertEqual((self.first.labels(), self.first.status().waiting), ([], 0))
        self.assertEqual([printer["id"] for printer in self.printers()], ["printer-1"])
        # Only the labels that were printed as usual are saved, not those that waited
        self.assertEqual(len(list(saved.iterdir())), 3)

    def test_a_profile_counts_with_and_without_an_existing_printer(self):
        tests = """
@pytest.mark.zpl_printer(profile="generic-300dpi")
def test_profile(zpl_printer):
    config = zpl_printer.config()
    assert (config["profile"], config["density"]) == ("generic-300dpi", "12")

@pytest.mark.zpl_printer(profile="generic-300dpi", density="8")
def test_own_density(zpl_printer):
    assert zpl_printer.config()["density"] == "8"

def test_default(zpl_printer):
    assert zpl_printer.config()["density"] == "8"
"""
        before = self.first.config()
        for options in ((), ("--zpl-attach=printer-1",)):
            with self.subTest(options):
                outcomes, output = self.pytest(tests, *options)
                self.assertEqual(outcomes, {"passed": 3}, output)
        self.assertEqual(self.first.config(), before)

    def test_an_existing_printer_gets_settings_back_that_a_newer_version_refuses(self):
        old = {"id": "printer-1", "name": "Old", "width": "16", "height": "40", "unit": "mm", "host": HOST}
        old |= {"port": str(free_port()), "isOn": True, "keepTcpSocket": False}
        url = self.start_server(settings=old)
        printer = ZplPrinter(url).ready()
        before = printer.config()
        tests = """
@pytest.mark.zpl_printer(width=2, height=1, unit="1")
def test_size(zpl_printer):
    zpl_printer.print(order(1))
    assert zpl_printer.wait_for_label().width == 2

def test_same(zpl_printer):
    assert zpl_printer.config()["width"] == "16"
"""
        outcomes, output = self.pytest(tests, f"--zpl-url={url}", "--zpl-attach=printer-1")
        self.assertEqual(outcomes, {"passed": 2}, output)
        self.assertEqual({**printer.config(), "isOn": True}, before)
        self.assertEqual(before["width"], "16")

    def test_an_existing_printer_has_paper_for_each_test_and_gets_its_roll_back(self):
        self.addCleanup(self.first.configure, labelSensor=False, simulateSpeed=False)
        self.addCleanup(self.first._request, "POST", "/roll", {"labels": None})
        tests = """
def refill(printer, labels):
    printer._request("POST", "/roll", {"labels": labels})

def assert_ready(printer):
    assert (printer.status().waiting, printer.status().held_by) == (0, [])
    assert printer.config()["labelsLeft"] is None
    printer.print(order(1))
    printer.wait_for_label()

def test_uses_the_last_label(zpl_printer):
    assert_ready(zpl_printer)
    refill(zpl_printer, 1)
    zpl_printer.print(order(2))
    assert zpl_printer.status().held_by == ["labelsLeft"]

def test_fails_with_labels_that_wait_for_paper(zpl_printer):
    assert_ready(zpl_printer)
    refill(zpl_printer, 1)
    zpl_printer.print(order(2) + order(3) + order(4))
    assert zpl_printer.status().waiting == 2
    assert False

@pytest.mark.zpl_printer(labelSensor=True)
def test_waits_for_a_start_signal(zpl_printer):
    assert_ready(zpl_printer)
    zpl_printer.print("^XA^MMA^XZ" + order(2))
    assert zpl_printer.status().held_by == ["noStartSignal"]

@pytest.mark.zpl_printer(labelSensor=True)
def test_waits_until_a_label_is_taken(zpl_printer):
    zpl_printer.print("^XA^MMT^XZ")
    assert_ready(zpl_printer)
    zpl_printer.print("^XA^MMP^XZ" + order(2) + order(3))
    assert zpl_printer.status().held_by == ["labelNotTaken"]

@pytest.mark.zpl_printer(labelSensor=True)
def test_leaves_a_scenario(zpl_printer):
    assert zpl_printer.status().held_by == []
    zpl_printer.print("^XA^MMT^XZ")
    assert_ready(zpl_printer)
    zpl_printer._request(
        "POST", "/scenario", {"version": 1, "steps": [{"printed": 1, "set": {"zplHeadOpen": True}}]}
    )

def test_is_clean_at_the_end(zpl_printer):
    assert_ready(zpl_printer)
    assert_ready(zpl_printer)
"""
        for roll in ({"labels": None}, {"labels": 5}, {"labels": 500, "left": 2}, {"labels": 3, "left": 0}):
            with self.subTest(roll):
                self.first._request("POST", "/roll", roll)
                before = self.first.config()
                outcomes, output = self.pytest(tests, "--zpl-attach=printer-1", "--timeout=20")
                self.assertEqual(outcomes, {"failed": 1, "passed": 5}, output)
                self.assertEqual(self.first.config(), before)
                self.assertEqual(before["labelsLeft"], roll.get("left", roll["labels"]))
                self.assertEqual((self.first.labels(), self.first.status().waiting), ([], 0))

    def test_a_copy_that_a_test_has_left_in_an_existing_printer_is_not_in_the_next_test(self):
        self.addCleanup(self.first._request, "POST", "/roll", {"labels": None})
        tests = """
SLOW = pytest.mark.zpl_printer(simulateSpeed=True, height=4)

@SLOW
@pytest.mark.parametrize("fails", [False, True])
def test_leaves_a_copy(zpl_printer, fails):
    assert zpl_printer.labels() == []
    zpl_printer.print("^XA^PR2^XZ" + order(1))  # takes two seconds
    zpl_printer.print("~JA")
    assert (zpl_printer.status().waiting, zpl_printer.status().printing) == (0, True)
    assert not fails

def test_sees_only_its_own(zpl_printer):
    assert not zpl_printer.status().printing
    assert zpl_printer.config()["labelsLeft"] is None
    zpl_printer.print(order(2))
    zpl_printer.wait_for_label(text="Order 2")
    assert len(zpl_printer.labels()) == 1
"""
        self.first._request("POST", "/roll", {"labels": 500, "left": 7})
        before = self.first.config()
        outcomes, output = self.pytest(tests, "--zpl-attach=printer-1", "--timeout=20")
        self.assertEqual(outcomes, {"failed": 1, "passed": 2}, output)
        self.assertEqual(self.first.config(), before)
        self.assertEqual(self.first.labels(), [])

    def test_the_port_outside_of_a_container_can_be_given(self):
        (self.folder / "pytest.ini").write_text("[pytest]\nzpl_attach = printer-1\nzpl_port = 19100\n")
        tests = "def test_port(zpl_printer):\n    assert zpl_printer.port == 19100"
        (self.folder / "conftest.py").write_text(OWN_PORT.replace('not request.config.getoption("--zpl-attach")', "0"))
        outcomes, output = self.pytest(tests)
        self.assertEqual(outcomes, {"passed": 1}, output)
        (self.folder / "pytest.ini").write_text("[pytest]\n")
        self.assertIn("--zpl-port needs --zpl-attach", self.pytest(tests, "--zpl-port=19100")[1])
        self.assertIn("--zpl-port must be a number", self.pytest(tests, "--zpl-attach=x", "--zpl-port=1x")[1])

    def test_parallel_workers_do_not_share_an_existing_printer(self):
        outcomes, output = self.pytest("def test_it(zpl_printer): pass", "--zpl-attach=printer-1", "-n2")
        self.assertEqual(outcomes, {"error": 1}, output)
        self.assertIn("cannot share the printer of --zpl-attach", output)
        outcomes, output = self.pytest("def test_it(zpl_printer): pass", "--zpl-attach=printer-1", "-n1")
        self.assertEqual(outcomes, {"passed": 1}, output)

    def test_the_address_is_an_option_and_the_password_comes_from_the_environment(self):
        url = self.start_server(PASSWORD=PASSWORD)
        ZplPrinter(url, password=PASSWORD).ready()
        tests = "def test_it(zpl_printer):\n    assert zpl_printer.labels() == []"
        outcomes, output = self.pytest(tests, f"--zpl-url={url}", ZPL_PRINTER_PASSWORD=PASSWORD)
        self.assertEqual(outcomes, {"passed": 1}, output)
        outcomes, output = self.pytest(tests, f"--zpl-url={url}")
        self.assertEqual(outcomes, {"error": 1}, output)
        self.assertIn("needs a password", output)

    def test_the_client_does_not_need_pytest(self):
        code = "import sys; sys.modules['pytest'] = None; import zpl_printer_client"
        subprocess.run([sys.executable, "-c", code], cwd=ROOT / "python-client", check=True)


if __name__ == "__main__":
    unittest.main()
