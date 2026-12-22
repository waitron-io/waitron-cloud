import http.client
import json
import math
import os
import signal
import smtplib
import ssl
import sys
import time
from contextlib import closing, contextmanager, suppress
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path
from urllib.parse import urlsplit


READINESS_URL = 'https://es.waitron.io/api/health/ready'
PROBE_DEADLINE = 20
MAX_OBSERVATION_GAP = 90
CERTIFICATE_WARNING_DAYS = 21


@contextmanager
def deadline(seconds):
    def expired(*_):
        raise TimeoutError('Network deadline expired')

    previous_handler = signal.signal(signal.SIGALRM, expired)
    try:
        signal.alarm(seconds)
        yield
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, previous_handler)


def ready(url, certificate=None):
    target = urlsplit(url)
    connect = http.client.HTTPSConnection if target.scheme == 'https' else http.client.HTTPConnection
    try:
        with deadline(PROBE_DEADLINE), closing(connect(target.hostname, target.port, timeout=8)) as connection:
            connection.request('GET', target.path)
            if certificate is not None:
                with suppress(ssl.SSLError, ValueError):
                    certificate.update(connection.sock.getpeercert())
            with connection.getresponse() as response:
                if response.status != 200:
                    return False
                body = response.read(4097)
        result = json.loads(body) if len(body) <= 4096 else None
        return isinstance(result, dict) and result.get('status') == 'ready'
    except (OSError, ValueError, http.client.HTTPException):
        return False


def send_alert(settings, subject='Spain account portal unavailable',
               text='The outside monitor confirmed that es.waitron.io is unavailable.'):
    message = EmailMessage()
    message['From'] = settings['sender']
    message['To'] = settings['recipient']
    message['Subject'] = subject
    message['Date'] = formatdate(usegmt=True)
    message['Message-ID'] = make_msgid(domain='es.waitron.io')
    message.set_content(text)
    with deadline(15):
        # A reply to QUIT cannot undo acceptance of the message by the relay.
        with closing(smtplib.SMTP_SSL(settings['host'], settings['port'], timeout=15,
                                      context=ssl.create_default_context())) as smtp:
            smtp.login(settings['username'], settings['password'])
            smtp.send_message(message)


def observe(state_path, is_ready, now, send):
    try:
        state = json.loads(state_path.read_text())
        if not isinstance(state, dict):
            raise ValueError('Invalid outage state')
        for key in ('last_at', 'failed_since', 'ready_since'):
            value = state.get(key, 0)
            if type(value) not in (int, float) or not math.isfinite(value):
                raise ValueError('Invalid outage observation time')
    except FileNotFoundError:
        state = {}
    except (ValueError, OverflowError):
        print('Damaged outage state, starting fresh', file=sys.stderr)
        state = {}

    if not 0 <= now - state.get('last_at', now) <= MAX_OBSERVATION_GAP:
        # Missing observations break a streak but cannot close a confirmed outage.
        state.pop('failed_since', None)
        state.pop('ready_since', None)

    if is_ready:
        if not state.get('confirmed') or now - state.setdefault('ready_since', now) >= 60:
            state_path.unlink(missing_ok=True)
            return 'Outage closed' if state.get('confirmed') else 'Portal ready'
        outcome = 'Portal ready, checking recovery'
    else:
        state.pop('ready_since', None)
        if now - state.setdefault('failed_since', now) >= 180:
            state['confirmed'] = True
        outcome = 'Portal readiness check failed'
        if state.get('confirmed') and not state.get('alerted'):
            try:
                send()
            except (OSError, ValueError, KeyError, smtplib.SMTPException):
                outcome = 'Outage confirmed, alert email failed'
            else:
                state['alerted'] = True
                outcome = 'Outage confirmed, alert email accepted'

    state['last_at'] = now
    temporary = state_path.with_suffix('.tmp')
    temporary.write_text(json.dumps(state))
    temporary.replace(state_path)
    return outcome


def watch_certificate(warned, certificate, now, send):
    ends = ssl.cert_time_to_seconds(certificate['notAfter'])
    if ends - now > CERTIFICATE_WARNING_DAYS * 86400:
        warned.unlink(missing_ok=True)
    elif not warned.exists():
        # Created before sending, so an unwritable disk cannot cause an email every minute.
        pending = warned.with_suffix('.tmp')
        pending.touch()
        try:
            send('Spain account portal certificate ends soon',
                 'The HTTPS certificate of es.waitron.io has not renewed. '
                 f'It ends on {time.strftime("%-d %B %Y", time.gmtime(ends))}.')
        except (OSError, ValueError, KeyError, smtplib.SMTPException):
            print('Certificate warning email failed')
        else:
            pending.replace(warned)
            print('Certificate warning email accepted')


def main():
    state = Path(os.environ['STATE_DIRECTORY']) / 'outage.json'
    credential = Path(os.environ['CREDENTIALS_DIRECTORY']) / 'smtp.json'

    def send(*message):
        send_alert(json.loads(credential.read_text()), *message)

    started_at = time.time()
    certificate = {}
    is_ready = ready(READINESS_URL, certificate)
    print(observe(state, is_ready, started_at, send))
    if is_ready:
        watch_certificate(state.with_name('certificate-warned'), certificate, started_at, send)


if __name__ == '__main__':
    main()
