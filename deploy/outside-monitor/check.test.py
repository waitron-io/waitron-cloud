import importlib
import json
import os
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch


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

    def test_slow_complete_response_still_misses_the_probe_deadline(self):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(handler):
                handler.send_response(200)
                handler.end_headers()
                threading.Event().wait(2)
                handler.wfile.write(b'{"status":"ready"}')

            def log_message(self, *_):
                pass

        with HTTPServer(('127.0.0.1', 0), Handler) as server:
            worker = threading.Thread(target=server.handle_request)
            worker.start()
            try:
                with patch.object(self.monitor, 'PROBE_DEADLINE', 1, create=True):
                    self.assertFalse(self.monitor.ready(f'http://127.0.0.1:{server.server_port}/ready'))
            finally:
                worker.join()

    def test_main_records_when_the_probe_started(self):
        now = 60

        def slow_failure(*_):
            nonlocal now
            now = 78
            return False

        directories = dict(STATE_DIRECTORY=str(self.state.parent), CREDENTIALS_DIRECTORY=str(self.state.parent))
        with patch.dict(os.environ, directories), patch.object(self.monitor.time, 'time', lambda: now), \
                patch.object(self.monitor, 'ready', slow_failure):
            self.monitor.main()
        self.assertEqual(json.loads(self.state.read_text())['last_at'], 60)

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
        self.observe(True, 240)
        self.observe(True, 299)
        self.assertTrue(self.state.exists(), 'A second check after 59 seconds cannot close the outage')
        self.observe(False, 300)
        self.observe(True, 360)
        self.assertTrue(self.state.exists(), 'A failed check restarts the recovery streak')
        self.observe(True, 420)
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

    def test_a_damaged_record_does_not_silence_later_outages(self):
        for damaged in ('', 'null', '{"last_at":"damaged"}', '{"failed_since":NaN}'):
            with self.subTest(damaged=damaged):
                self.state.write_text(damaged)
                self.sent.clear()
                for second in (0, 60, 120, 180):
                    self.observe(False, second)
                self.assertEqual(self.sent, [180])

    @contextmanager
    def tls_endpoint(self, response, days=1):
        key, cert = self.state.with_name('key.pem'), self.state.with_name('cert.pem')
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', str(days),
                        '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', str(key), '-out', str(cert)],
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
                            if response.startswith(b'HTTP'):
                                tls.recv(4096)
                            tls.sendall(response)
                    except ssl.SSLError:
                        pass

            worker = threading.Thread(target=serve)
            worker.start()
            try:
                yield server.getsockname()[1]
            finally:
                worker.join()

    def test_untrusted_portal_certificate_is_refused(self):
        response = b'HTTP/1.1 200 OK\r\nContent-Length: 18\r\n\r\n{"status":"ready"}'
        with self.tls_endpoint(response) as port:
            self.assertFalse(self.monitor.ready(f'https://127.0.0.1:{port}/ready'))

    def test_untrusted_mail_certificate_is_refused(self):
        with self.tls_endpoint(b'421 Test server closing\r\n') as port:
            with self.assertRaises(ssl.SSLCertVerificationError):
                self.monitor.send_alert(dict(host='127.0.0.1', port=port,
                                             sender='alerts@example.test', recipient='owner@example.test',
                                             username='synthetic', password='synthetic'))

    def run_main(self, days_left=None, is_ready=True, refused=False):
        def answer(_, certificate):
            if days_left is not None:
                ends = time.gmtime(1_800_000_000 + days_left * 86400)
                certificate['notAfter'] = time.strftime('%b %d %H:%M:%S %Y GMT', ends)
            return is_ready

        def send(_, *message):
            if refused:
                raise OSError('synthetic mail failure')
            self.sent.append(message)

        self.state.with_name('smtp.json').write_text('{}')
        directories = dict(STATE_DIRECTORY=str(self.state.parent), CREDENTIALS_DIRECTORY=str(self.state.parent))
        with patch.dict(os.environ, directories), patch.object(self.monitor, 'ready', answer), \
                patch.object(self.monitor, 'send_alert', send), \
                patch.object(self.monitor.time, 'time', lambda: 1_800_000_000):
            self.monitor.main()

    def test_certificate_end_date_is_read_over_tls(self):
        response = b'HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 18\r\n\r\n{"status":"ready"}'
        certificate = {}
        with self.tls_endpoint(response, days=20) as port, \
                patch.dict(os.environ, SSL_CERT_FILE=str(self.state.with_name('cert.pem'))):
            self.assertTrue(self.monitor.ready(f'https://127.0.0.1:{port}/ready', certificate))
        ends = ssl.cert_time_to_seconds(certificate['notAfter'])
        self.assertAlmostEqual(ends, time.time() + 20 * 86400, delta=60)

    def test_unreadable_certificate_does_not_fail_the_readiness_check(self):
        response = b'HTTP/1.1 200 OK\r\nContent-Length: 18\r\n\r\n{"status":"ready"}'
        with self.tls_endpoint(response) as port, \
                patch.dict(os.environ, SSL_CERT_FILE=str(self.state.with_name('cert.pem'))), \
                patch.object(ssl.SSLSocket, 'getpeercert', side_effect=ValueError('synthetic')):
            self.assertTrue(self.monitor.ready(f'https://127.0.0.1:{port}/ready', {}))

    def test_certificate_with_21_days_left_sends_one_email_until_renewed(self):
        self.run_main(22)
        self.assertEqual(self.sent, [])
        for days_left in (21, 21, 20, 1):
            self.run_main(days_left)
        self.assertEqual(self.sent, [('Spain account portal certificate ends soon',
                                      'The HTTPS certificate of es.waitron.io has not renewed. It ends on 5 February 2027.')])
        self.run_main(60)
        self.run_main(20)
        self.assertEqual(len(self.sent), 2)

    def test_refused_certificate_email_is_retried_on_the_next_check(self):
        self.run_main(20, refused=True)
        self.run_main(20)
        self.run_main(20)
        self.assertEqual(len(self.sent), 1)

    def test_portal_down_leaves_the_certificate_warning_as_it_was(self):
        for days_left in (None, 20):
            self.run_main(days_left, is_ready=False)
        self.assertEqual(self.sent, [])
        self.run_main(20)
        for days_left in (None, 60):
            self.run_main(days_left, is_ready=False)
        self.run_main(20)
        self.assertEqual(len(self.sent), 1)

    def test_failed_certificate_check_leaves_the_outage_result(self):
        self.state.write_text(json.dumps(dict(last_at=1_799_999_940, confirmed=True, alerted=True)))
        with self.assertRaises(KeyError):
            self.run_main()
        self.assertEqual(json.loads(self.state.read_text()), dict(
            last_at=1_800_000_000, confirmed=True, alerted=True, ready_since=1_800_000_000))


if __name__ == '__main__':
    unittest.main()
