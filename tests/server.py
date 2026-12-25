"""本機伺服器與假的 Google 服務，只供開發與測試使用。

    python tests/server.py          正式設定（連到 Google），http://localhost:8000/MyWebDBMS/
    python tests/server.py --fake   假的 Google 服務，http://localhost:8001/MyWebDBMS/
"""

import argparse
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent.parent
BASE_PATH = "/MyWebDBMS/"

# 只提供上線網站的檔案，避免本機伺服器把 .git、.venv 等內容送出去。
SITE_FILES = {"index.html", "app.css", "sw.js", "manifest.webmanifest"}
SITE_DIRS = ("js/", "icons/", "sample-note/")
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
}

FAKE_TOKEN = "fake-access-token"
FAKE_CLIENT_ID = "test-client-id.apps.googleusercontent.com"
FAKE_ROOT_ID = "fake-root-folder"
FOLDER_MIME = "application/vnd.google-apps.folder"


class Server:
    """在背景執行緒服務一個處理器；stop() 之後該埠號真的無法連線。"""

    def __init__(self, respond, port=0):
        # hang.set() 之後收下連線但不回應，直到 stop()。
        self.hang = threading.Event()
        self._release = threading.Event()
        server = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if server.hang.is_set():
                    server._release.wait()
                    return
                self._reply(*respond(self))

            do_OPTIONS = do_GET

            def _reply(self, status, headers, body):
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                if "Content-Length" not in headers:
                    self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self._httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.port = self._httpd.server_port
        self.origin = f"http://127.0.0.1:{self.port}"
        self.stopped = False
        threading.Thread(
            target=self._httpd.serve_forever, args=(0.05,), daemon=True
        ).start()

    def stop(self):
        if not self.stopped:
            self.stopped = True
            self._release.set()
            self._httpd.shutdown()
            self._httpd.server_close()


class FakeGoogle(Server):
    """假的 GIS script 與 Drive API。測試可調整屬性來模擬各種狀況。"""

    def __init__(self):
        self.requests = []  # (path, Authorization 標頭)
        self.gis_gate = threading.Event()  # clear() 可讓 GIS script 暫停回應
        self.gis_gate.set()
        self.popup_error = None  # 例如 "popup_closed"
        self.drive_status = None  # 例如 401
        self.page_size = 2
        self.folders = {
            FAKE_ROOT_ID: [
                {"id": "f1", "name": "程式筆記", "mimeType": FOLDER_MIME},
                {"id": "f2", "name": "旅行 清單.html", "mimeType": "text/html"},
                {"id": "f3", "name": "<b>不是粗體</b>", "mimeType": "text/plain"},
            ]
        }
        super().__init__(self._respond)

    def _respond(self, request):
        url = urlsplit(request.path)
        if url.path == "/gsi/client":
            self.gis_gate.wait(10)
            script = (ROOT / "tests" / "fake_google" / "gis.js").read_text("utf-8")
            options = {"token": FAKE_TOKEN, "popupError": self.popup_error}
            script = script.replace("__OPTIONS__", json.dumps(options))
            headers = {"Content-Type": CONTENT_TYPES[".js"], "Cache-Control": "no-store"}
            return 200, headers, script.encode()

        cors = {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Authorization",
            "Cache-Control": "no-store",
        }
        if request.command == "OPTIONS":
            return 204, cors, b""

        authorization = request.headers.get("Authorization")
        self.requests.append((url.path, authorization))

        def reply(status, data):
            headers = {**cors, "Content-Type": "application/json; charset=utf-8"}
            return status, headers, json.dumps(data).encode()

        if url.path != "/drive/v3/files":
            return reply(404, {"error": {"code": 404}})
        if self.drive_status or authorization != f"Bearer {FAKE_TOKEN}":
            status = self.drive_status or 401
            return reply(status, {"error": {"code": status}})

        query = parse_qs(url.query)
        match = re.fullmatch(r"'([^']+)' in parents and trashed = false", query["q"][0])
        if not match:
            return reply(400, {"error": {"code": 400}})
        files = self.folders.get(match[1], [])
        start = int(query.get("pageToken", ["0"])[0])
        end = start + self.page_size
        data = {"files": files[start:end]}
        if end < len(files):
            data["nextPageToken"] = str(end)
        return reply(200, data)


class Recorder(Server):
    """扮演「外部網站」，記下所有抵達的請求。"""

    def __init__(self):
        self.paths = []

        def respond(request):
            self.paths.append(request.path)
            return 200, {"Access-Control-Allow-Origin": "*"}, b""

        super().__init__(respond)


class Site(Server):
    """以子路徑提供網站。給了 google 時，改寫回應內容讓 App 連到假服務。"""

    def __init__(self, google=None, external_origin=None, client_id=FAKE_CLIENT_ID, port=0):
        self.google = google
        self.external_origin = external_origin
        self.client_id = client_id
        self.changes = {}  # 檔名 -> 對內容做的改寫函式
        self.truncated = set()  # 這些檔案只送出一部分就斷線
        super().__init__(self._respond, port)
        self.url = f"{self.origin}{BASE_PATH}"

    def _respond(self, request):
        path = urlsplit(request.path).path
        missing = 404, {"Content-Type": "text/plain"}, b"not found"
        if not path.startswith(BASE_PATH):
            return missing
        name = path[len(BASE_PATH):] or "index.html"
        if ".." in name or not (name in SITE_FILES or name.startswith(SITE_DIRS)):
            return missing
        file = ROOT / name
        if not file.is_file():
            return missing
        body = file.read_bytes()
        if self.google:
            body = self._rewrite(name, body)
        if name in self.changes:
            body = self.changes[name](body)
        content_type = CONTENT_TYPES.get(file.suffix, "application/octet-stream")
        headers = {"Content-Type": content_type, "Cache-Control": "no-cache"}
        if name in self.truncated:
            headers["Content-Length"] = str(len(body) + 100)
        return 200, headers, body

    def _rewrite(self, name, body):
        def replace(body, old, new):
            assert old.encode() in body, f"{name} 找不到要改寫的 {old}"
            return body.replace(old.encode(), new.encode())

        if name == "index.html":  # App 的 CSP 只改放行來源
            body = replace(body, "https://accounts.google.com", self.google.origin)
            body = replace(body, "https://www.googleapis.com", self.google.origin)
        if name == "js/config.js":  # scope 是識別字串，不改寫
            for address in ("https://accounts.google.com/gsi/client", "https://www.googleapis.com/drive/v3"):
                new = self.google.origin + urlsplit(address).path
                body = replace(body, address, new)
            # 正式值不論空白或已填入，一律換成測試值。
            body, count = re.subn(rb"clientId: '[^']*'", f"clientId: '{self.client_id}'".encode(), body)
            assert count == 1, f"{name} 找不到要改寫的 clientId"
        if name == "sample-note/script.js" and self.external_origin:
            body = replace(body, "https://example.com", self.external_origin)
        return body


def main():
    parser = argparse.ArgumentParser(description="MyWebDBMS 本機伺服器")
    parser.add_argument("--fake", action="store_true", help="使用假的 Google 服務")
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    google = FakeGoogle() if args.fake else None
    # 假服務與正式設定用不同埠號，避免兩者的 Service Worker 快取互相沿用。
    site = Site(google, port=args.port or (8001 if args.fake else 8000))
    print(f"網址：http://localhost:{site.port}{BASE_PATH}")
    if args.fake:
        print(f"假的筆記根資料夾 ID：{FAKE_ROOT_ID}")
    print("按 Ctrl+C 結束")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
