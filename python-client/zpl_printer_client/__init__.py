"""Test what your application prints on Zebra printers, with a running ZPL Printer Emulator."""

from __future__ import annotations

import base64
import json
import os
import socket
import time
from collections.abc import Iterable
from dataclasses import dataclass, field, fields
from datetime import datetime
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode, urlsplit

__all__ = [
    "Barcode",
    "Comparison",
    "Field",
    "Label",
    "Problem",
    "Scan",
    "Status",
    "UnreadBarcode",
    "ZplPrinter",
    "ZplPrinterError",
]

# The settings behind each fault. Some faults are reported by both ~HS and ~HQES.
FAULTS = {
    "paused": ["zplPrinterPaused"],
    "paper_out": ["zplPaperOut", "hqesMediaOut"],
    "head_open": ["zplHeadOpen", "hqesHeadOpen"],
    "ribbon_out": ["zplRibbonOut", "hqesRibbonOut"],
    "head_too_hot": ["zplHeadTooHot", "hqesPrintheadOverTemp"],
    "motor_too_hot": ["zplMotorOverheat", "hqesMotorOverTemp"],
    "cutter_fault": ["zplCutterFault", "hqesCutterFault"],
    "paper_jam": ["zplPaperJam"],
    "rewind_fault": ["zplRewindFault"],
    "no_reply": ["tcpNoReply"],
}
# Connection faults that have an amount: the setting, and how many of its unit are in one of ours
AMOUNTS = {"delay": ("tcpDelay", 1000), "drop_after": ("tcpDropAfter", 1)}
FAULT_NAMES = [*FAULTS, *AMOUNTS]

REPLY_MARGIN = 10  # seconds that the emulator may take on top of a requested wait
REQUEST_SECONDS = 30  # of any other request


class ZplPrinterError(Exception):
    """status is the HTTP status if the emulator answered, and details is what it answered."""

    def __init__(self, message: str, status: int | None = None, details: Any = None):
        super().__init__(message)
        self.status = status
        self.details = details


@dataclass(frozen=True)
class Field:
    """A text or barcode on a label."""

    type: str
    """'text' or the kind of barcode, such as 'code128', 'ean13' or 'qrcode'"""
    data: str
    """Decoded from the ZPL, without check digits that the printer adds"""
    x: int
    """Position in dots, as in ^FO or ^FT"""
    y: int


@dataclass(frozen=True)
class Barcode:
    """A barcode that was read from the image of a label."""

    type: str
    """With the names of Field, such as 'code128'"""
    data: str
    """What a scanner returns, with check digits. The application identifiers of GS1 are in parentheses."""
    x: int
    """About the left upper corner in the image, in dots"""
    y: int


@dataclass(frozen=True)
class UnreadBarcode:
    """A barcode of the ZPL that was not read from the image."""

    type: str
    data: str
    """As in Field"""
    reason: str
    """'unreadable', or 'unsupported' when the reader does not know this kind of barcode"""


@dataclass(frozen=True)
class Scan:
    """What a barcode reader finds in the image of a label, and the barcodes of the ZPL that it did not read."""

    barcodes: list[Barcode]
    unread: list[UnreadBarcode]


@dataclass(frozen=True)
class Problem:
    """A mistake in ZPL."""

    severity: str
    """'error': not printed or not known, 'warning': probably not what was meant, 'info': good to know"""
    message: str
    command: str | None
    """Such as '^FO', or None for text that belongs to no command"""
    line: int
    """Starts at 1, and so does column"""
    column: int


@dataclass(frozen=True)
class Status:
    """How many labels a fault holds, and which one."""

    waiting: int
    held_by: list[str]
    reason: str
    printing: bool = False
    """Whether a copy is being printed. ~JA does not stop it."""


@dataclass(frozen=True)
class Comparison:
    """How much a label differs from an image. The pixels and percentage are None if the sizes differ."""

    match: bool
    size: str
    expected_size: str
    different_pixels: int | None
    different_percent: float | None
    diff: bytes | None = field(repr=False)
    """PNG with the differences in red, or None if nothing differs or the sizes do"""


@dataclass(frozen=True)
class Label:
    """A printed label. width and height are in inches."""

    id: str
    zpl: str
    fields: list[Field]
    width: float
    height: float
    timestamp: datetime
    png: bytes = field(repr=False)
    _printer: ZplPrinter = field(repr=False, compare=False)

    @property
    def texts(self) -> list[str]:
        return [item.data for item in self.fields if item.type == "text"]

    @property
    def barcodes(self) -> list[str]:
        return [item.data for item in self.fields if item.type != "text"]

    def scan(self) -> Scan:
        """What a barcode reader finds in the image. fields and barcodes are what the ZPL says."""
        result = self._printer._request("GET", f"/labels/{quote(self.id, safe='')}/scan")
        return Scan(
            [_read(Barcode, item) for item in result["barcodes"]],
            [_read(UnreadBarcode, item) for item in result["unread"]],
        )

    def match_barcodes(self, expected: Iterable[str | tuple[str, str]]) -> None:
        """
        Raise an error unless a barcode reader finds exactly these barcodes in the image, in any order. Each is its
        data, or (type, data). A barcode of the ZPL that cannot be read is an error too, unless the reader does not
        know its kind.
        """
        wanted = [("any", item) if isinstance(item, str) else item for item in expected]
        result = self.scan()
        read = [(item.type, item.data) for item in result.barcodes]
        extra, missing = list(read), []
        # Those with a type first, so that one without a type does not take their barcode
        for kind, data in sorted(wanted, key=lambda item: item[0] == "any"):
            found = next((item for item in extra if item[1] == data and kind in ("any", item[0])), None)
            if found:
                extra.remove(found)
            else:
                missing.append((kind, data))
        unreadable, unsupported = (
            [(item.type, item.data) for item in result.unread if item.reason == reason]
            for reason in ("unreadable", "unsupported")
        )
        if not (missing or extra or unreadable):
            return

        lines = [
            "The barcodes on the label are not the expected ones",
            f"Expected: {_describe(wanted) or 'none'}",
            f"Read from the image: {_describe(read) or 'none'}",
            f"In the ZPL: {_describe((item.type, item.data) for item in self.fields if item.type != 'text') or 'none'}",
        ]
        if unreadable:
            lines.append(f"Cannot be read: {_describe(unreadable)}")
        if unsupported:
            lines.append(f"Of a kind that the reader does not know: {_describe(unsupported)}")
        raise ZplPrinterError("\n".join(lines), details=result)

    def compare(self, png: bytes, *, tolerance: float = 0) -> Comparison:
        """Compare with a PNG file. tolerance is the percentage of pixels that may differ."""
        path = f"/labels/{quote(self.id, safe='')}/compare{_query(tolerance=tolerance)}"
        result = self._printer._request("POST", path, png, "image/png")
        return Comparison(
            match=result["match"],
            size=result["size"],
            expected_size=result["expectedSize"],
            different_pixels=result["differentPixels"],
            different_percent=result["differentPercent"],
            diff=_from_data_url(result["diff"]) if result["diff"] else None,
        )

    def match_reference(
        self, file: str | os.PathLike[str], *, tolerance: float = 0, update: bool | None = None
    ) -> None:
        """
        Raise an error unless the label looks like the reference image in file. The reference is created
        if there is none, except on CI, and replaced if update is true or UPDATE_LABELS is set.
        """
        file = Path(file)
        if update is None:
            update = bool(os.environ.get("UPDATE_LABELS"))
        exists = file.exists()
        if not exists and os.environ.get("CI") and not update:
            raise ZplPrinterError(f"There is no reference image {file}. Create it by running the test locally.")
        if update or not exists:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(self.png)
            return

        result = self.compare(file.read_bytes(), tolerance=tolerance)
        actual_file, diff_file = file.with_suffix(".actual.png"), file.with_suffix(".diff.png")
        for old in (actual_file, diff_file):
            old.unlink(missing_ok=True)
        if result.match:
            return

        actual_file.write_bytes(self.png)
        if result.diff:
            diff_file.write_bytes(result.diff)
            share = f"{result.different_pixels} pixels ({result.different_percent:.3f}%)"
            problem = f"{share} differ, see {diff_file}"
        else:
            problem = f"it is {result.size} pixels instead of {result.expected_size}, see {actual_file}"
        raise ZplPrinterError(f"The label does not match {file}: {problem}", details=result)


class ZplPrinter:
    """One printer of a running emulator: the first one, unless printer_id is given."""

    def __init__(
        self, url: str = "http://127.0.0.1:4000", *, printer_id: str | None = None, password: str | None = None
    ):
        self.url = url.rstrip("/")
        self.printer_id = printer_id
        self._password = password
        self._is_own = False  # made by create()

    def __repr__(self) -> str:
        return f"ZplPrinter({self.url!r}, printer_id={self.printer_id!r})"

    @classmethod
    def create(
        cls,
        url: str = "http://127.0.0.1:4000",
        *,
        name: str | None = None,
        password: str | None = None,
        **settings: Any,
    ) -> ZplPrinter:
        """Add a printer with its own port and labels, and start it. Use it in a with statement, or call remove()."""
        body = {} if name is None else {"name": name}
        added = cls(url, password=password)._call("POST", "/api/printers", body)
        printer = cls(url, printer_id=added["printer"]["id"], password=password)
        printer._is_own = True
        try:
            if settings:
                printer.configure(**settings)
            printer.start()
        except BaseException:
            printer._try_to_remove()
            raise
        return printer

    def __enter__(self) -> ZplPrinter:
        return self

    def __exit__(self, error_type: object, *_: object) -> None:
        if not self._is_own:
            return
        if error_type:
            self._try_to_remove()  # the first error is the one to show
        else:
            self.remove()

    @property
    def host(self) -> str:
        """The host to print to: the one in the address of the emulator."""
        return urlsplit(self.url).hostname or ""

    @property
    def port(self) -> int:
        """The TCP port to print to."""
        return int(self.config()["port"])

    def ready(self, *, timeout: float = 30) -> ZplPrinter:
        """Wait until the emulator answers, for example while its container starts."""
        end = time.monotonic() + timeout
        while True:
            left = max(end - time.monotonic(), 0.1)  # a server can accept a request, and stay silent
            try:
                self._request("GET", "/config", timeout=min(left, REQUEST_SECONDS))
                return self
            except ZplPrinterError as error:
                if error.status or time.monotonic() >= end:  # it answers, or never will
                    raise
            time.sleep(0.2)

    def print(self, zpl: str | bytes) -> str:
        """Send ZPL over HTTP. Returns what the printer replied, '' if nothing."""
        reply: str = self._request("POST", "/print", _encode(zpl), "text/plain")["response"]
        return reply

    def check(self, zpl: str | bytes) -> list[Problem]:
        """Find mistakes in ZPL without printing it, in the order of the ZPL."""
        problems = self._request("POST", "/check", _encode(zpl), "text/plain")["problems"]
        return [_read(Problem, problem) for problem in problems]

    def clear(self) -> None:
        """Remove the printed labels. Labels held by a fault stay."""
        self._request("DELETE", "/labels")

    def labels(self, *, text: str | None = None, barcode: str | None = None) -> list[Label]:
        """The printed labels, oldest first. Filter by part of a text, or by the exact data of a barcode."""
        return self._labels(self._request("GET", f"/labels{_query(text=text, barcode=barcode)}"))

    def wait_for_labels(
        self, count: int, *, text: str | None = None, barcode: str | None = None, timeout: float = 10
    ) -> list[Label]:
        """Wait until count labels match, and return all that do, oldest first. timeout is at most 60 seconds."""
        query = _query(count=count, text=text, barcode=barcode, timeout=round(timeout * 1000))
        try:
            return self._labels(self._request("GET", f"/labels/wait{query}", timeout=timeout + REPLY_MARGIN))
        except ZplPrinterError as error:
            if error.status != 408:
                raise
            raise self._explain(error, text, barcode) from None

    def wait_for_label(self, *, text: str | None = None, barcode: str | None = None, timeout: float = 10) -> Label:
        """Wait until a label matches, and return the newest that does."""
        return self.wait_for_labels(1, text=text, barcode=barcode, timeout=timeout)[-1]

    def status(self) -> Status:
        """How many labels a fault holds, and which one."""
        status = self._request("GET", "/status")
        return Status(status["waiting"], status["heldBy"], status["reason"], status.get("printing", False))

    def set_faults(self, **faults: float) -> None:
        """
        Set or clear faults, such as paper_out=True or delay=2 (seconds). Faults that are not named stay
        as they are.
        """
        settings: dict[str, Any] = {}
        for name, value in faults.items():
            if name in AMOUNTS:
                setting, factor = AMOUNTS[name]
                settings[setting] = round(value * factor)
            elif name in FAULTS:
                settings.update(dict.fromkeys(FAULTS[name], bool(value)))
            else:
                raise TypeError(f"Unknown fault '{name}'. Known faults: {', '.join(FAULT_NAMES)}")
        self.configure(**settings)

    def clear_faults(self) -> None:
        """Clear every fault. Labels that were held are printed."""
        self.set_faults(**dict.fromkeys(FAULT_NAMES, False))

    def config(self) -> dict[str, Any]:
        """The settings, including the TCP port."""
        settings: dict[str, Any] = self._request("GET", "/config")
        return settings

    def configure(self, **settings: Any) -> dict[str, Any]:
        """Change settings, such as width=2 and height=1. Returns all of them."""
        changed: dict[str, Any] = self._request("POST", "/config", settings)["configs"]
        return changed

    def start(self) -> None:
        """Accept connections on the TCP port."""
        self._request("POST", "/tcp/start")

    def stop(self) -> None:
        """Refuse connections, as if the printer were switched off."""
        self._request("POST", "/tcp/stop")

    def remove(self) -> None:
        """Remove a printer that was made with create()."""
        if not self.printer_id:
            raise TypeError("Only a printer with an ID can be removed")
        self._request("DELETE", "")

    def _try_to_remove(self) -> None:
        try:
            self.remove()
        except ZplPrinterError:
            pass

    def _labels(self, labels: list[dict[str, Any]]) -> list[Label]:
        return [  # the API lists the newest first
            Label(
                id=label["id"],
                zpl=label["zpl"],
                fields=[_read(Field, item) for item in label["fields"]],
                width=label["width"],
                height=label["height"],
                timestamp=datetime.fromisoformat(label["timestamp"].replace("Z", "+00:00")),
                png=_from_data_url(label["image"]),
                _printer=self,
            )
            for label in reversed(labels)
        ]

    # Say why no label came, so that a failing test can be understood from its message
    def _explain(self, error: ZplPrinterError, text: str | None, barcode: str | None) -> ZplPrinterError:
        details = error.details
        wanted = [f"{name} {value!r}" for name, value in (("text", text), ("barcode", barcode)) if value is not None]
        lines = [details["error"]]
        if wanted:
            lines.append(f"Expected: {' and '.join(wanted)}")
        if details["reason"]:
            lines.append(f"The printer does not print: {details['reason']}. Labels waiting: {details['waiting']}")
        if details["renderErrors"]:
            lines.append(f"Not rendered: {'; '.join(details['renderErrors'])}")
        try:
            printed = self.labels()
        except ZplPrinterError:
            printed = []
        lines.append("Printed:" if printed else "Nothing was printed")
        for label in printed:
            content = _describe((item.type, item.data) for item in label.fields)
            lines.append(f"- {content or 'no text or barcode'}")
        return ZplPrinterError("\n".join(lines), error.status, details)

    def _request(self, method: str, path: str, *args: Any, **options: Any) -> Any:
        base = f"/api/printers/{quote(self.printer_id, safe='')}" if self.printer_id else "/api"
        return self._call(method, base + path, *args, **options)

    def _call(
        self,
        method: str,
        path: str,
        body: Any = None,
        content_type: str = "application/json",
        timeout: float = REQUEST_SECONDS,
    ) -> Any:
        headers = {} if body is None else {"Content-Type": content_type}
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode()
        if self._password:  # unlike a bearer token, this can hold any character
            headers["Authorization"] = f"Basic {base64.b64encode(f':{self._password}'.encode()).decode()}"

        # Not urllib.request, which would send this to the proxy of the environment
        address = urlsplit(self.url)
        if address.scheme not in ("http", "https") or not address.hostname:
            raise ValueError(f"The address must start with http:// or https://, not {self.url!r}")
        connect = HTTPSConnection if address.scheme == "https" else HTTPConnection
        connection = connect(address.hostname, address.port, timeout=timeout)
        try:
            connection.request(method, address.path + path, body, headers)
            response = connection.getresponse()
            status, content = response.status, response.read()
        except (OSError, HTTPException) as error:
            reason = (
                f"no answer after {timeout:.3g} s" if isinstance(error, socket.timeout) else error
            )  # TimeoutError since 3.10
            raise ZplPrinterError(f"Cannot reach the ZPL printer emulator at {self.url}: {reason}") from error
        finally:
            connection.close()

        try:
            answer = json.loads(content)
        except ValueError:
            raise ZplPrinterError(
                f"{self.url} is not a ZPL printer emulator, or an old version ({method} {path} returned {status})",
                status,
            ) from None
        if status == 401:
            problem = "refuses the password" if self._password else "needs a password. Pass it as password=..."
            raise ZplPrinterError(f"The ZPL printer emulator at {self.url} {problem}", status, answer)
        if status >= 400:
            raise ZplPrinterError(answer.get("error") or f"{method} {path} returned {status}", status, answer)
        return answer


def _describe(items: Iterable[tuple[str, str]]) -> str:
    return ", ".join(f"{kind} {data!r}" for kind, data in items)


def _encode(zpl: str | bytes) -> bytes:
    return zpl.encode() if isinstance(zpl, str) else zpl


def _query(**parameters: Any) -> str:
    return "?" + urlencode({name: value for name, value in parameters.items() if value is not None})


def _from_data_url(url: str) -> bytes:
    return base64.b64decode(url.split(",", 1)[1])


def _read(kind: Any, values: dict[str, Any]) -> Any:
    """Newer emulators can send more than this version knows."""
    return kind(**{item.name: values[item.name] for item in fields(kind)})
