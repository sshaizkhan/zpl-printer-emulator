"""The parts of the emulator's HTTP API that the tests need. It only uses Python's own modules."""

import base64
import json
import os
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


class Emulator:
    def __init__(self, url="http://localhost:4000"):
        self.url = f"{url}/api"

    def add_printer(self, name, **settings):
        """Use a new printer, so that other tests do not see its labels."""
        printer = self._call("POST", "/printers", {"name": name})["printer"]
        self.url += f"/printers/{printer['id']}"
        self._call("POST", "/config", settings)
        self._call("POST", "/tcp/start")
        return int(printer["port"])

    def remove_printer(self):
        self._call("DELETE", "")

    def clear(self):
        self._call("DELETE", "/labels")

    def labels(self):
        return self._call("GET", "/labels")

    def wait_for_labels(self, count, timeout=10000):
        """The printed labels, oldest first."""
        labels = self._call("GET", f"/labels/wait?{urlencode({'count': count, 'timeout': timeout})}")
        return labels[::-1]

    def check(self, zpl):
        return self._call("POST", "/check", zpl.encode("utf-8"), "text/plain")["problems"]

    def assert_looks_like(self, label, file):
        """Compare with a reference image. It is created if UPDATE_LABELS is set."""
        file = Path(file)
        image = decode(label["image"])
        if os.environ.get("UPDATE_LABELS"):
            file.write_bytes(image)
            return
        result = self._call("POST", f"/labels/{label['id']}/compare", file.read_bytes(), "image/png")
        if not result["match"]:
            file.with_suffix(".actual.png").write_bytes(image)
            if result.get("diff"):
                file.with_suffix(".diff.png").write_bytes(decode(result["diff"]))
            raise AssertionError(f"The label does not look like {file}: {result['differentPixels']} pixels differ")

    def _call(self, method, path, body=None, content_type="application/json"):
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode()
        request = Request(self.url + path, body, {"Content-Type": content_type}, method=method)
        try:
            with urlopen(request, timeout=30) as response:
                return json.load(response)
        except HTTPError as error:
            raise AssertionError(f"{method} {path}: {error.read().decode()}") from None


def decode(data_url):
    return base64.b64decode(data_url.split(",")[1])


def texts(label):
    return [field["data"] for field in label["fields"] if field["type"] == "text"]


def barcodes(label):
    return [field["data"] for field in label["fields"] if field["type"] != "text"]
