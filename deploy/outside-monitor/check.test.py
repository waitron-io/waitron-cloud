import importlib
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


class MonitorTest(unittest.TestCase):
    def setUp(self):
        self.assertTrue(Path(__file__).with_name('check.py').is_file(), 'Outside checker is missing')
        self.monitor = importlib.import_module('check')
        self.state = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'outage.json'
        self.sent = []

    def observe(self, ready, second, send=None):
        self.monitor.observe(self.state, ready, second, send or (lambda: self.sent.append(second)))

    def test_only_direct_http_200_with_ready_json_counts(self):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(handler):
                status, body = responses[handler.path]
                handler.send_response(status)
                if status == 302:
                    handler.send_header('Location', '/ready')
                handler.end_headers()
                handler.wfile.write(body)

            def log_message(self, *_):
                pass

        responses = {
            '/ready': (200, b'{"status":"ready"}'),
            '/error': (503, b'{"status":"ready"}'),
            '/redirect': (302, b''),
            '/malformed': (200, b'ready'),
            '/unready': (200, b'{"status":"unready"}'),
        }
        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                for route in responses:
                    with self.subTest(route=route):
                        self.assertEqual(self.monitor.ready(f'http://127.0.0.1:{server.server_port}{route}'), route == '/ready')
            finally:
                server.shutdown()
                worker.join()

    def test_fresh_failures_send_one_alert_after_three_minutes(self):
        for second in (0, 60, 120, 179):
            self.observe(False, second)
        self.assertEqual(self.sent, [])
        for second in (180, 240, 600):
            self.observe(False, second)
        self.assertEqual(self.sent, [180])

    def test_stale_failure_or_a_healthy_probe_restarts_confirmation(self):
        for ready, second in ((False, 0), (False, 60), (False, 240), (True, 300),
                              (False, 360), (False, 420), (False, 480), (False, 540)):
            self.observe(ready, second)
        self.assertEqual(self.sent, [540])

    def test_only_two_good_checks_a_minute_apart_close_an_outage(self):
        for second in (0, 60, 120, 180):
            self.observe(False, second)
        for ready, second in ((True, 240), (True, 299), (False, 300),
                              (True, 360), (True, 420)):
            self.observe(ready, second)
        self.assertFalse(self.state.exists())
        for second in (480, 540, 600, 660):
            self.observe(False, second)
        self.assertEqual(self.sent, [180, 660])

    def test_refused_mail_is_retried_on_the_next_failure(self):
        def refuse():
            raise OSError('synthetic mail failure')

        for second in (0, 60, 120):
            self.observe(False, second)
        self.observe(False, 180, refuse)
        self.observe(False, 240)
        self.observe(False, 300)
        self.assertEqual(self.sent, [240])

    def test_untrusted_mail_certificate_is_refused(self):
        key, cert = self.state.with_name('key.pem'), self.state.with_name('cert.pem')
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-subj', '/CN=localhost', '-keyout', str(key), '-out', str(cert)],
                       check=True, capture_output=True)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        with socket.create_server(('127.0.0.1', 0)) as server:
            server.settimeout(3)

            def serve():
                connection, _ = server.accept()
                with connection:
                    try:
                        with context.wrap_socket(connection, server_side=True) as tls:
                            tls.sendall(b'421 Test server closing\r\n')
                    except ssl.SSLError:
                        pass

            worker = threading.Thread(target=serve)
            worker.start()
            try:
                with self.assertRaises(ssl.SSLCertVerificationError):
                    self.monitor.send_alert(dict(host='127.0.0.1', port=server.getsockname()[1],
                                                 sender='alerts@example.test', recipient='owner@example.test',
                                                 username='synthetic', password='synthetic'))
            finally:
                worker.join()


if __name__ == '__main__':
    unittest.main()
