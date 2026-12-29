"""The pytest fixture zpl_printer: a printer for each test, without labels, waiting jobs or faults of another one."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import time
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any

import pytest

from . import Comparison, ZplPrinter, ZplPrinterError

DEFAULT_URL = "http://127.0.0.1:4000"
CONNECTION_FAULTS = {"tcpDelay": 0, "tcpNoReply": False, "tcpDropAfter": 0}
# The settings in status.json. Others can tell about the machine, such as path.
SHOWN_SETTINGS = ["width", "height", "unit", "density", "sizeFromZpl", "keepTcpSocket", "isOn", *CONNECTION_FAULTS]
# These can hold a label or slow it down, and are put back afterwards. Labels that nobody has waited for are not saved.
WHILE_EMPTYING = {"labelSensor": False, "simulateSpeed": False, "saveLabels": False}
EMPTY_TIMEOUT = 30  # seconds until the labels that wait in an existing printer must be gone

PRINTER = pytest.StashKey[ZplPrinter]()  # of the running test


def pytest_addoption(parser: pytest.Parser) -> None:
    group = parser.getgroup("zpl", "ZPL Printer Emulator")
    for name, metavar, text in (
        ("url", "URL", f"address of the emulator (default: $ZPL_PRINTER_URL or {DEFAULT_URL})"),
        ("attach", "ID", "use this printer of the emulator, such as printer-1, instead of a new one for each test"),
        ("port", "PORT", "TCP port to print to with --zpl-attach, if it is not the one in the printer's settings"),
        ("artifacts", "FOLDER", "save the labels and the status of the printer here when a test fails"),
    ):
        group.addoption(f"--zpl-{name}", metavar=metavar, help=text)
        parser.addini(f"zpl_{name}", text, default="")
    group.addoption("--zpl-artifacts-zpl", action="store_true", help="also save the ZPL of the labels")


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line("markers", "zpl_printer(**settings): settings of the fixture zpl_printer, such as width=2")
    port = _option(config, "port")
    if port and not _option(config, "attach"):
        raise pytest.UsageError("--zpl-port needs --zpl-attach. A new printer has a port of its own")
    if port and not re.fullmatch("[0-9]+", port):
        raise pytest.UsageError(f"--zpl-port must be a number, not {port!r}")


@pytest.fixture(scope="session")
def _zpl_emulator(request: pytest.FixtureRequest) -> ZplPrinter:
    """The printer to attach to, or the first one. Waits only once for an emulator that is not there."""
    config = request.config
    url = _option(config, "url") or os.environ.get("ZPL_PRINTER_URL") or DEFAULT_URL
    printer = _ExistingPrinter(
        url,
        printer_id=_option(config, "attach") or None,
        password=os.environ.get("ZPL_PRINTER_PASSWORD"),
    )
    if printer.printer_id and getattr(config, "workerinput", {}).get("workercount", 1) > 1:
        pytest.fail("Parallel tests cannot share the printer of --zpl-attach. Run them without -n", pytrace=False)
    printer.published_port = int(_option(config, "port") or 0)
    return printer.ready()


@pytest.fixture
def zpl_printer(request: pytest.FixtureRequest, _zpl_emulator: ZplPrinter) -> Iterator[ZplPrinter]:
    """A printer for this test. Print to its host and port. Its settings come from the marker zpl_printer."""
    settings: dict[str, Any] = {}
    for marker in reversed(list(request.node.iter_markers("zpl_printer"))):  # the closest one counts
        settings.update(marker.kwargs)

    if _zpl_emulator.printer_id:
        printers = _attach(_zpl_emulator, settings)
    else:
        printers = _create(_zpl_emulator, {"name": request.node.name, **settings})
    with printers as printer:
        request.node.stash[PRINTER] = printer
        yield printer
        del request.node.stash[PRINTER]


@pytest.hookimpl(hookwrapper=True, tryfirst=True)  # after other plugins, which can turn a failure into a skip
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo[None]) -> Generator[None, Any, None]:
    report = (yield).get_result()
    artifacts = _option(item.config, "artifacts")
    printer = item.stash.get(PRINTER, None)  # it is removed after this
    if not (report.failed and artifacts and printer):
        return
    # Relative to the root, because a test can change the current folder
    folder = item.config.rootpath / artifacts / _folder_name(item.nodeid)
    try:
        _save_artifacts(printer, folder, call, with_zpl=item.config.getoption("--zpl-artifacts-zpl"))
        message = f"Saved in {folder}"
    except (OSError, ZplPrinterError) as error:
        message = f"Not saved: {error}"
    report.sections.append(("Labels and status of the printer", message))


class _ExistingPrinter(ZplPrinter):
    published_port = 0
    """The port outside of a container, or 0 if it is the one in the settings"""

    @property
    def port(self) -> int:
        return self.published_port or super().port


@contextmanager
def _create(emulator: ZplPrinter, settings: dict[str, Any]) -> Iterator[ZplPrinter]:
    with ZplPrinter.create(emulator.url, password=emulator._password, **settings) as printer:
        yield printer


@contextmanager
def _attach(printer: ZplPrinter, settings: dict[str, Any]) -> Iterator[ZplPrinter]:
    before = {name: value for name, value in printer.config().items() if not _is_fault(name)}
    roll = {"labels": before["rollSize"], "left": before["labelsLeft"]}  # configure() leaves it as it is
    try:
        _empty(printer)
        # Only what the test needs, because other settings would count more than those of a profile
        printer.configure(**{**{name: before[name] for name in WHILE_EMPTYING}, **settings})
        printer.start()
        yield printer
    finally:
        _empty(printer)
        printer._request("POST", "/roll", roll)
        printer.configure(**before)
        if before["isOn"]:
            printer.start()


def _is_fault(setting: str) -> bool:
    return setting.startswith(("zpl", "hqes")) or setting in CONNECTION_FAULTS


def _empty(printer: ZplPrinter) -> None:
    """
    Remove labels, waiting jobs and faults, stop the printer, and put in an endless roll. The caller sets
    WHILE_EMPTYING again. The waiting labels are printed and then removed. ~JA is not known after a ^CT, and does not
    stop the copy that is being printed: that one is no longer waiting, but would show up in the next test.
    """
    printer.stop()  # also discards what a delay holds
    printer._request("DELETE", "/scenario")  # it could still set a fault
    settings: dict[str, Any] = {name: False for name in printer.config() if _is_fault(name)}
    settings.update({**CONNECTION_FAULTS, **WHILE_EMPTYING})
    printer.configure(**settings)
    printer._request("POST", "/roll", {"labels": None})  # without paper, the waiting labels would stay
    end = time.monotonic() + EMPTY_TIMEOUT
    while True:
        printer.configure(**settings)  # again, because ^PQ can pause
        status = printer.status()
        if not status.waiting and not status.printing:
            break
        if time.monotonic() >= end:
            left = f"{status.waiting} labels" if status.waiting else "A label"
            raise ZplPrinterError(f"{left} of an earlier test did not finish printing within {EMPTY_TIMEOUT} s")
        time.sleep(0.02)
    printer.configure(labelSensor=True)  # only shows now whether a label is still to be taken
    if "labelNotTaken" in printer.status().held_by:
        printer._request("POST", "/label-taken")
    printer.clear()


def _option(config: pytest.Config, name: str) -> str:
    value: str = config.getoption(f"--zpl-{name}") or config.getini(f"zpl_{name}")
    return value


def _folder_name(test: str) -> str:
    """The number tells tests apart whose names only differ in other characters, or after the first 100."""
    number = hashlib.sha256(test.encode()).hexdigest()[:8]
    return f"{re.sub(r'[^A-Za-z0-9_.-]+', '-', test)[:100]}-{number}"


def _save_artifacts(printer: ZplPrinter, folder: Path, call: pytest.CallInfo[None], *, with_zpl: bool) -> None:
    if folder.exists():  # from an earlier run
        shutil.rmtree(folder)
    folder.mkdir(parents=True)
    labels = printer.labels()
    settings = printer.config()
    status = {
        "printed": len(labels),
        **asdict(printer.status()),
        "settings": {name: settings[name] for name in SHOWN_SETTINGS if name in settings},
    }
    (folder / "status.json").write_text(json.dumps(status, indent=2) + "\n", "utf-8")
    for number, label in enumerate(labels, 1):
        (folder / f"label-{number}.png").write_bytes(label.png)
        if with_zpl:
            (folder / f"label-{number}.zpl").write_text(label.zpl, "utf-8")
    comparison = getattr(call.excinfo and call.excinfo.value, "details", None)  # of match_reference()
    if isinstance(comparison, Comparison) and comparison.diff:
        (folder / "diff.png").write_bytes(comparison.diff)
