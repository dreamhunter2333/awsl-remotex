from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from json import dumps
from math import pi, sin
from pathlib import Path
from struct import pack
from subprocess import DEVNULL, TimeoutExpired, run
from wave import open as wave_open


TONE = "/tmp/remotex-e2e-tone.wav"
with wave_open(TONE, "wb") as wave:
    wave.setparams((1, 2, 48000, 0, "NONE", ""))
    wave.writeframes(b"".join(pack("<h", int(8192 * sin(2 * pi * 440 * i / 48000))) for i in range(48000)))


class Fixture(BaseHTTPRequestHandler):
    def clipboard(self):
        if self.path == "/vnc/clipboard":
            return ["xclip", "-display", ":99", "-selection", "clipboard"]
        if self.path == "/rdp/clipboard":
            display = Path("/home/fixture/.e2e-rdp-display")
            if display.is_file():
                return ["env", "XAUTHORITY=/home/fixture/.Xauthority", "xclip",
                        "-display", display.read_text().strip(), "-selection", "clipboard"]
        return None

    def do_GET(self):
        if self.path == "/ssh/result":
            result = Path("/tmp/ssh-result")
            if not result.is_file():
                return self.reply(404)
            return self.reply(200, dumps({"text": result.read_text()}).encode())
        if self.path in ("/rdp/pointer", "/vnc/pointer"):
            state = Path(f"/tmp/{self.path[1:4]}-pointer.json")
            if not state.exists():
                return self.reply(404)
            return self.reply(200, state.read_bytes())
        if self.path == "/rdp":
            sesman = Path("/var/log/xrdp-sesman.log").read_text()
            xrdp = Path("/var/log/xrdp.log").read_text()
            self.reply(200, dumps({
                "failed": sesman.count("AUTHFAIL: user=fixture "),
                "accepted": xrdp.count("connected to Xorg_pid="),
            }).encode())
            return
        xclip = self.clipboard()
        if xclip is None:
            self.reply(404)
            return
        try:
            result = run([*xclip, "-out"], capture_output=True, timeout=3)
        except TimeoutExpired:
            return self.reply(503, b"Clipboard read timed out")
        self.reply(200 if result.returncode == 0 else 404, result.stdout)

    def do_POST(self):
        if self.path != "/rdp/audio":
            self.reply(404)
            return
        runtime = Path("/home/fixture/.e2e-rdp-audio")
        if not runtime.is_file():
            self.reply(503)
            return
        try:
            result = run(["runuser", "-u", "fixture", "--", "env", f"XDG_RUNTIME_DIR={runtime.read_text().strip()}",
                          "pw-play", "--target", "xrdp-sink", TONE], capture_output=True, timeout=5)
        except TimeoutExpired:
            self.reply(503, b"PipeWire playback timed out")
            return
        self.reply(204 if result.returncode == 0 else 503, result.stderr if result.returncode else b"")

    def do_PUT(self):
        xclip = self.clipboard()
        if xclip is None:
            self.reply(404)
            return
        text = self.rfile.read(int(self.headers["Content-Length"]))
        try:
            result = run([*xclip, "-in"], input=text, stdout=DEVNULL, stderr=DEVNULL, timeout=3)
        except TimeoutExpired:
            return self.reply(503, b"Clipboard write timed out")
        self.reply(204 if result.returncode == 0 else 503)

    def reply(self, status, body=b""):
        self.send_response(status)
        self.end_headers()
        self.wfile.write(body)


ThreadingHTTPServer(("0.0.0.0", 8000), Fixture).serve_forever()
