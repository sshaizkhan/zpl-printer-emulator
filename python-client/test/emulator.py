"""What the tests share: the real server, with labels rendered offline."""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parents[2]
if not os.environ.get("TEST_INSTALLED"):
    sys.path.insert(0, str(ROOT / "python-client"))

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


class EmulatorTestCase(unittest.TestCase):
    @classmethod
    def start_server(cls, settings=None, **variables):
        """settings: of a printer that it has saved, such as by an older version"""
        folder = tempfile.mkdtemp(prefix="zpl-client-")
        cls.addClassCleanup(shutil.rmtree, folder, ignore_errors=True)
        if settings:
            (Path(folder) / "config.json").write_text(json.dumps({"printers": [settings]}))
        port = free_port()
        env = {**os.environ, "PORT": str(port), "CONFIG_DIR": folder, "PASSWORD": "", "LABELARY_URL": "", **variables}
        server = subprocess.Popen(
            ["node", str(ROOT / "web" / "server" / "index.js")], env=env, stdout=subprocess.DEVNULL
        )
        cls.addClassCleanup(server.wait)
        cls.addClassCleanup(server.kill)
        return f"http://{HOST}:{port}"
