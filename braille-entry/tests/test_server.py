#!/usr/bin/env python3
"""server.py 自测：起真实 HTTP 服务，验证页面与静态资源、健康检查、404 与路径穿越。"""
import importlib.util
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("braille_server", ROOT / "server.py")
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.make_server("127.0.0.1", 0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)

    def get(self, path):
        return urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}", timeout=5)

    def test_index(self):
        with self.get("/") as r:
            body = r.read().decode("utf-8")
            self.assertEqual(r.status, 200)
            self.assertIn("text/html", r.headers["Content-Type"])
            self.assertIn("盲文并击录入台", body)
            self.assertIn("braille-core.js", body)
            self.assertIn("app.js", body)
            self.assertIn('id="editor"', body)

    def test_static_assets(self):
        for path, marker in [
            ("/braille-core.js", "ChordMachine"),
            ("/app.js", "selectionchange"),
            ("/style.css", ".key"),
        ]:
            with self.get(path) as r:
                self.assertEqual(r.status, 200)
                self.assertIn(marker, r.read().decode("utf-8"))
                self.assertEqual(r.headers.get("Cache-Control"), "no-store")

    def test_healthz(self):
        with self.get("/healthz") as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.read().strip(), b"ok")

    def test_404(self):
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.get("/no-such-file")
        self.assertEqual(ctx.exception.code, 404)

    def test_path_traversal_blocked(self):
        # ../server.py 应被限制在 static/ 内，读不到项目源码
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.get("/../server.py")
        self.assertIn(ctx.exception.code, (400, 404))


if __name__ == "__main__":
    unittest.main(verbosity=2)
