#!/usr/bin/env python3
"""Trusted per-turn staging. Candidate archives remain opaque on the host."""
import hashlib
import io
import re
import base64
import json
import os
from pathlib import Path
import shutil
import shlex
import signal
import secrets
import selectors
import subprocess
import sys
import tarfile
import time
import host
import operations
from host import MAX_TURN_MS, resource_id

MAX_BUNDLE = 641 * 1024 * 1024
LIMITS = {'request.json': 65536, 'source.tar': 512 * 1024 * 1024}
PACKAGE_SHA512 = {name: {base64.b64decode(value) for value in values} for name, values in {
    'ui.tgz': [
        'MzgeKuubpLe6LPEL1M6hZgWDuNSBeyQNVGnzw/J29UwKeZ/6nTKD8k/H1nrSMeOx95C/3f34eNYQtbMM8P+2ng==',
        'SzF5SF/NXCVkOwVIS9XLcVr1vQ6EOF14QHqqXs4QXRwG9dWdp3HBY1JTubRA8+Ygpx0z9Y8M0RE37Dliduy59w==',
        'Q8pKTZfC6K9M9Y1ZWfugy+j8A7fqLcwoc/BALmwBi/5b1fQud690WZXFfoFbgBR1768Ffr+90qHreGq+7UUwPw==',
        '1PhncKtXnoXOLDGoGNRlUuYkF5kHrorjEUxkO7c7ZKAD3uLYtwPA/no5wSBid+WGjTuZQz/pWmWYmqXLvHC6AQ==',
        '59/NOGjBOVcOoS6+/yR0c/5caZe3ZfC7lSfnFExs8fcmHMIXcJVRsbVmLNxAwB2Nn6IVzKI8jmeXi9aiSNXxgw==',
        'a3Y06SKZ3ImEvyEdi4vGV5KNVLpU14j6o/t4Bi9NnJCMftmR3SGW2SqupEmpbymrz5Rgq2dka5HBxQbwIvDjXQ==',
        'MdUvSJXvgqnbIu5hhrnyH5PyMcpMgpar9xDsiMl19okYk7BEko+h4UjX81NT8q8q9NvpBgV3a7bN/ku0YPl6bQ==',
        'b9UNEcje+j0ICW3Npumm6Aau4vmgghU7TIVg0ukJZtrhttd4nwuX/PeiBqOSYVMD0R8xFxVzPwcV0vWPSMPMwg==',
        'th3YK/ZUpXDhqoSfXQKmSBmOIyIb7WD8LT+IUIDxj0mUYKN4D1Ei4LUJ7gLjoZhVVB2opoJtQSfeOcaHrMwkOw==',
        'PipDRYiLUpV3f3nTZqQspt4UG2YRIHPQUYnjm8uKXda/dLl+7edhWPP/dLbXvfYMk4hANtBgR0eIyoMpPUQvcQ==',
        'XjvxywM4/QVcXAS1Vz9kKfa8OuyWa11LZBRjBNnpemJgabw7xTzHHKeunF8JL6kk50v9F4j2tcW2yUzIADa8zQ==',
        'jkjDdLhfoDGEajgplxHy4VBKX+JjLaCpIh4No9jUHPj2RHfGK+MXVUbHMrkqWFRIrnO7mWS3gLTtdUzj5P9l9w==',
        'yzLo9da3vZH9w9goAtRJBuztrPfXbP1B57gZN4UrjWP7DXiOkkqu9kBPOACjACOdLC13aUt3KFkB7Fi26Ix0xg==',
        'iyjDrKtlCQdW2N3c82sY/OYIDCWQ9pG0CaJA/QLGXRXt+/kxp82WBbadriQigLNNtTPAA7poALjMSb08yjoK+g==',
        'gGwSlYHiwmFO3CLIWIDfwXkHmEObj8mSEnTxNfXHcW7adZgO1RdG4o8kSjwp2wDWsB+G5BNihRjUC364Vl5J4w==',
        'jkc7i+2/n9Ah021ctPFUS2jLuZ8Fm1nO3OneDEGSbw6XcKWy66eS3smanMV5jcZjNwwXhZpYmek6jxXWRSitOw==',
        'C2JwPUDnAPUY9WAwlT7+48j455nGXXJtUZggH7wY1FT8UtU6UGbrAcsVm5u4KamRLtuGMHWCqjgX1IgbIa/dRQ==',
        'QQCA/SzL6qx0meRPxBVTCAT5ZW8b2gIpuLxMpYRdioLzq88p1ubK4kcBxwQNnDDJ+sSogFEWyUbksz0/sol9Ng==',
        'I7EzMml4K8qcb8wB2ZfG9oV8IE57wdJUNj7VpLEftrEtt3WboOVkvOHK4KDeNECfrEblitjOlsHKfBXglz6tYQ==',
        'lBVYG6+d0a/P4+xL41e5Y/DYW/YtXitjB31wRWBOv9LJOcpf+Q4NpGrJ0Mk7rZLk4YAEyzF40H3KTXJwg2Oe7Q==',
        'UDO3BEEPBksL/rXG3vmdtYx0ag03hFTY+8hoyl/kWiI865VtBJv7yglLn1021mEzEucnrk7A4xpO6ZwzRgWVoA==',
        'RhFXl4O7frb8xa3mbqKXuHD6A/QCRxeG2uOK5Z+Gs2+088pr3zVsijWwOMqMdCvIbUFpDOJyLPJhFAJ2kwhsRA==',
        'UZt3L0r7BrRFEy9Huw8PwmDAHC9tm4PJLVrthSwqh/Vm+CN/ieWM7AAyGBDtjmA58ZAj89hqFFoPPrQWbl2GxA==',
    ],
    'contract-0.2.9.tgz': ['L69COV7C5WiqiuyVGfICKwnK0irYLClis8AKCtDnIJtTiOByROrnu8rnbc2YFCFwQ98MdGr5BPeyW9Wk2VRY3g=='],
    'contract-0.2.14.tgz': ['bSvM7Sha3SPtWvqRrUzsLa7qijIIR3e984z6frGLZFHIG6yyH0l5JsPR6cJpyFcD3rqC2ogtMjm86D2kq4KyZQ=='],
    'contract-0.2.16.tgz': ['R+3qPQL3EUsEDECu56WaHKEu/ADdv2didGwwyf0pg7RPzkvQ0ATJCjpdIYccziCjZY7On76WA2VhPPoks/6JDg=='],
    'contract-0.2.33.tgz': ['i72eqk3zl3KYPhxTOoJB/nLYomElqFEbUGucgKOvWntWKF8gkKAUKCXTw71/9SinSyIUr4qD/prf/i2u4jC3SA=='],
    'contract-0.2.34.tgz': ['NG/3JC8GYBYFasH4puaZHl2X3H3R7RVXhqgs8yPz3JgbGX3VjTWl9eVK/yL4yL8+gqdMcWF4kqwYP8+xV87lMw=='],
    'contract-0.2.37.tgz': ['5V7Yr/pXFFPIrLr0HmtWvEjr/QzNsq/BKXg1Ibmu+V0XLYPn+Lu5z/d6HOkPpPBoiBSXk0WpPXkwoyPW2RxmIQ=='],
    'contract-0.2.42.tgz': ['I8sbUouB8rxGntiyZwfD5Gaf0KqoPS9/nsNgIj7nEg6eFu7E7DuZ2CC8suzfU1e9iru8HPI9SLUMru/UiECXig=='],
    'contract-0.2.45.tgz': ['VK/eiYddQU3VfjsdgTxjmAQXcbjt33jBwp+8Flxc+dSQoXtlfXq9EApmPrppm28JiduYVM288efEBLTZ8qMTpQ=='],
    'contract-0.2.55.tgz': ['8nC9w4l5pnZP/vBG1Whn+g+69pcY4UZrLb47ZtmrEOCMFabwlmct39s457S32habf2TqXwMheHmTX4H/U5w5SA=='],
    'contract-0.2.86.tgz': ['l2ggEKB4q466TVD3le4e1D8vxAa7Dvc++b8izoCuMNlFU+ALY/jOnpW3hqI1cGhhKS72zqzA4LbQOzIFCx7P5A=='],
    'contract-0.2.91.tgz': ['33+N2iacSlhLuWZmjjk5cGxyBbPf2gOCislxxVfBDx3V7bDMej8y5+YwekK74Fr37c+jw9YA6UoECag7u7TiJg=='],
    'contract-0.2.96.tgz': ['NhGGJ4ac6rUYbX1OL26PJpMG8O01aT0IuHLIJvZqrfSr0QI/awj+m/777/g1898dBDl4RPaf0wMIi2IitxtXYg=='],
    'contract-0.2.104.tgz': ['S+wY7GAyYYfzCncVxZzYV+rwO/bRpFYT2F12SOafw/XNjjBY5wxeS5J9OeIP1xIiLP+Da4a/Bl/M5eYCv9nYmA=='],
    'contract-0.2.110.tgz': ['SmdgMOj4dH7kpjk9jNK4UH9lK6xWa9cY6evA+tJKnCR6iDj4ebCZvbvDq+Ax7Yg64FZu9/Ezauu4Q7td+nMA+g=='],
    'contract-0.2.127.tgz': ['i+Rgi2H5XlDWpkeT7z1EEXZDDLlZuVAs0LxcWCiiCQaXADPnFjp8rMLjCliSxHwSLVmJW3D0yvfC8kiPSenSNQ=='],
    'contract-0.2.130.tgz': ['sjsN1Qg3aoUNrZXv6JvPwG0WftC1jhQCXB2UciktcahlpSEGx8dxUZugMWTEIQ5Ay/RsQMn6x4jphTGQLExEyA=='],
    'contract-0.2.158.tgz': ['c3sn8c2k8uB5nzIQhb5MJnOJXqnBcTekpeXA8AsFmCxc9KMo9PkHhyFTpilGlDNw0tBuiyTa0Ojs0s1JGCtM6g=='],
    'contract-0.2.163.tgz': ['byY1QoQKtfxRx7GwlNC/dmQhjWWUeW6rDJC2X04T2P4/H2uatt3AKFBbOos1bCEnFxr3NYVeCsJdVnVGo/VtIg=='],
    'contract-0.2.165.tgz': ['crIaokVu4ON30sZKTsNgsCqy0xIO5d51YGngpaa7SboiQh2W00aCOLZruj7rLLi708h9gV35HtlVAiPnT/ewtQ=='],
    'contract-0.2.181.tgz': ['7/sV6Gm1kSsPBSM99I+CkP5XXnp14uucoZwp0A9buKJ2wvypWPfTkfvN50dlZ7Vi6klPyFLAAKOp/AphuFAYiA=='],
    'contract-0.2.187.tgz': ['hSlGXijnBCiNepT7Lts0zTUy7qJ7mnY8+fpQVMWK/qsi4GMiQuyjJOC9k1gawxuSwacaRA3ChFEXqZFwFuDxBg=='],
    'contract-0.2.191.tgz': ['uGaL8xxPDaERR3utxoSRkI4O6NCaOt4BtRhgdYVGd9frsZFPVBuExW0XWn8iTxkaZlkbBl7LHIq3QiPSFcImNQ=='],
    'contract-0.2.195.tgz': ['Fd+bOoasHaDwH2KeZxoKmMgAyJs1ClyWRue3S2T4jcZ0Fo5ebcAOd3Mpm5dO37twr+VOkd0kgOySWW3xgp3RjA=='],
}.items()}
CONTROL = host.ROOT/'control'
OPERATIONS = host.ROOT/'operations'
RECIPE = Path(__file__).resolve().parent


def valid_ci_job(ci):
    if ci['workflowPath'] == '.github/workflows/mutation.yml':
        return (ci['workflowId'] == 322140533 and ci['event'] in ['schedule', 'workflow_dispatch'] and
                ci['attempt'] == 1 and ci['sourceSha'] == ci['workflowSha'] and
                re.fullmatch(r'mutation-(?:ui|db|ui-core)-[1-9][0-9]?', ci['jobKey']))
    return (ci['workflowPath'] in ['.github/workflows/disposable-ci-canary.yml', '.github/workflows/ci.yml'] and
            ci['event'] in ['workflow_dispatch', 'pull_request', 'push', 'schedule'] and
            re.fullmatch(r'(?:typecheck(?:-1)?|test-dashboard-[1-6]|test-server-(?:[1-9]|1[0-9]|2[0-4])|test-heavy-[1-3]|test-till-[1-9]|test-ui-1|(?:server-probe|image-smoke|changes|ci|publish|server-queue-watchdog|mutation-shared-aggregate|test-server-stream|test-(?:server|heavy|fiscal-verifactu|till|dashboard|venue-service|provisioning)-merge|lint|root-guards|bundle-smoke|test-(?:setup|customer-menu|staffing|bookings|media|payments-stripe|payments-sumup|identity|workforce|light-a|light-b|adjustments))-1|test-fiscal-verifactu-[1-4]|test-venue-service-[1-4]|test-provisioning-[1-6]|mutation-shared-[1-7])', ci['jobKey']))


def request_identity(value, resource, now=None):
    now = int(time.time()*1000) if now is None else now
    if not isinstance(value, dict) or set(value) not in ({'resourceId', 'snapshot', 'argv', 'deadline'},
            {'resourceId', 'snapshot', 'argv', 'deadline', 'ci'},
            {'resourceId', 'snapshot', 'argv', 'deadline', 'ci', 'guestMemoryMiB'}):
        raise ValueError('Unknown or missing turn request field')
    if 'guestMemoryMiB' in value:
        host.guest_memory_mib(value['guestMemoryMiB'])
    argv = value['argv']
    digest = value['snapshot']
    if (value['resourceId'] != resource or not isinstance(digest, str) or len(digest) != 64 or
            any(c not in '0123456789abcdef' for c in digest) or
            not isinstance(argv, list) or not 1 <= len(argv) <= 256 or
            any(not isinstance(v, str) or len(v) > 16384 or '\0' in v for v in argv) or not argv[0] or
            type(value['deadline']) is not int or not now < value['deadline'] <= now+MAX_TURN_MS):
        raise ValueError('Invalid or expired turn request')
    if 'ci' in value:
        ci = value['ci']
        keys = ['repositoryId', 'workflowId', 'workflowPath', 'workflowSha', 'workflowDigest', 'event',
                'sourceSha', 'sourceTree', 'runId', 'attempt', 'jobId', 'jobKey']
        if (not isinstance(ci, dict) or set(ci) != set(keys) or
                any(type(ci[k]) is not int or not 0 < ci[k] <= 9007199254740991 for k in ['repositoryId','workflowId','runId','attempt','jobId']) or
                not isinstance(ci['jobKey'],str) or not valid_ci_job(ci) or
                any(not isinstance(ci[k],str) or not re.fullmatch(r'[a-f0-9]{40}',ci[k]) for k in ['workflowSha','sourceSha','sourceTree']) or
                not isinstance(ci['workflowDigest'],str) or not re.fullmatch(r'[a-f0-9]{64}',ci['workflowDigest'])):
            raise ValueError('Invalid CI identity')
        canonical = json.dumps({k:ci[k] for k in keys},separators=(',',':')).encode()
        if value['snapshot'] != hashlib.sha256(canonical).hexdigest() or argv != ['/opt/actions-runner/bin/Runner.Listener','run']:
            raise ValueError('CI request identity differs')
    return value


def receive_ci(root, resource, stream):
    resource_id(resource)
    raw = stream.read(65537)
    if len(raw)>65536:
        raise ValueError('CI request byte limit exceeded')
    value = request_identity(json.loads(raw), resource)
    if 'ci' not in value:
        raise ValueError('CI request required')
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Unsafe transfer root')
    target=root/resource
    target.mkdir(mode=0o700)
    try:
        host.write_json(target/'request.json',value)
    except BaseException:
        shutil.rmtree(target)
        raise
    return value


def receive(root, resource, stream):
    resource_id(resource)
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Unsafe transfer root')
    target = root/resource
    try:
        target.mkdir(mode=0o700)
    except FileExistsError:
        raise ValueError('This turn already has a transfer')
    try:
        bundle = target/'bundle.tar'
        size = 0
        with bundle.open('xb') as output:
            while True:
                data = stream.read(1024*1024)
                if not data:
                    break
                size += len(data)
                if size > MAX_BUNDLE:
                    raise ValueError('Turn bundle byte limit exceeded')
                output.write(data)
        seen = set()
        with tarfile.open(bundle, 'r:') as archive:
            for entry in archive:
                if (entry.name not in {*LIMITS, *PACKAGE_SHA512} or entry.name in seen or not entry.isfile() or
                        entry.pax_headers or entry.size < 0 or entry.size > LIMITS.get(entry.name, 64*1024*1024)):
                    raise ValueError('Unknown, duplicate or unsafe transfer member')
                seen.add(entry.name)
                with archive.extractfile(entry) as source, (target/entry.name).open('xb') as output:
                    shutil.copyfileobj(source, output, length=1024*1024)
                    output.flush()
                    os.fsync(output.fileno())
        if not set(LIMITS) <= seen:
            raise ValueError('Missing transfer member')
        raw_request = json.loads((target/'request.json').read_text())
        now = int(time.time()*1000)
        candidate = raw_request
        if (isinstance(raw_request, dict) and type(raw_request.get('deadline')) is int and
                now < raw_request['deadline'] <= now+MAX_TURN_MS+5000):
            candidate = {**raw_request, 'deadline': min(raw_request['deadline'], now+MAX_TURN_MS)}
        request = request_identity(candidate, resource, now=now)
        if request != raw_request:
            normalized = target/'request-normalized.json'
            host.write_json(normalized, request)
            os.replace(normalized, target/'request.json')
            operations.sync_directory(target)
        with (target/'source.tar').open('rb') as source:
            if hashlib.file_digest(source, 'sha256').hexdigest() != request['snapshot']:
                raise ValueError('Snapshot digest mismatch')
        for name in seen & PACKAGE_SHA512.keys():
            with (target/name).open('rb') as source:
                if hashlib.file_digest(source, 'sha512').digest() not in PACKAGE_SHA512[name]:
                    raise ValueError('Private package integrity mismatch')
        bundle.unlink()
        return request
    except (OSError, ValueError, tarfile.TarError) as error:
        shutil.rmtree(target)
        raise ValueError(str(error)) from error


def command(argv, deadline, stdin=None, capture=False, check=True):
    remaining = (deadline-int(time.time()*1000))/1000
    if remaining <= 0:
        raise TimeoutError('Absolute turn deadline exceeded')
    memory_input=stdin.getvalue() if isinstance(stdin,io.BytesIO) else None
    if memory_input is not None and (capture or len(memory_input)>65536):
        raise ValueError('Invalid memory-only command input')
    child = subprocess.Popen(argv, stdin=subprocess.PIPE if memory_input is not None else stdin or subprocess.DEVNULL,
                             stdout=subprocess.PIPE if capture else None,
                             stderr=subprocess.DEVNULL if capture else None,
                             start_new_session=True)
    try:
        if capture:
            output = bytearray()
            with selectors.DefaultSelector() as reader:
                reader.register(child.stdout, selectors.EVENT_READ)
                while True:
                    remaining = (deadline-int(time.time()*1000))/1000
                    if remaining <= 0:
                        raise TimeoutError('Absolute turn deadline exceeded')
                    if not reader.select(min(remaining, .2)):
                        continue
                    data = os.read(child.stdout.fileno(), min(65536, 4097-len(output)))
                    if not data:
                        break
                    output.extend(data)
                    if len(output) > 4096:
                        raise ValueError('Host capture output byte limit exceeded')
            child.wait(timeout=max(.001, (deadline-int(time.time()*1000))/1000))
            output = bytes(output)
        else:
            output, _ = child.communicate(input=memory_input,timeout=remaining)
        if check and child.returncode:
            raise ValueError(f'Turn stage failed with status {child.returncode}')
        return child.returncode, output
    finally:
        try:
            os.killpg(child.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            pass
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait()
        if child.stdout is not None:
            child.stdout.close()


def turn_directory(resource):
    resource_id(resource)
    directory = CONTROL/resource
    if directory.is_symlink() or not directory.is_dir() or directory.stat().st_uid != 0:
        raise ValueError('Missing or unsafe turn control directory')
    return directory


def guest_ssh(directory):
    return ['ssh', '-i', str(directory/'key'), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes',
            '-o', 'StrictHostKeyChecking=yes', '-o', f'UserKnownHostsFile={directory}/known',
            '-o', 'ConnectTimeout=3', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=2',
            '-p', str(22000+host.slot_id(directory.name)), 'root@127.0.0.1']


def wait_for_guest(directory, deadline):
    boot_end = min(deadline, int(time.time()*1000)+120000)
    while int(time.time()*1000) < boot_end:
        code, output = command(['ssh-keyscan', '-T', '2', '-t', 'ed25519', '-p', str(22000+host.slot_id(directory.name)), '127.0.0.1'],
                               boot_end, capture=True, check=False)
        if code == 0 and output.strip():
            (directory/'known').write_bytes(output)
            break
        time.sleep(0.25)
    else:
        raise TimeoutError('Guest did not boot within120seconds')
    ssh = guest_ssh(directory)
    # Cloud-init can restart sshd after keyscan succeeds; retry only its read-only readiness check.
    while int(time.time()*1000) < boot_end:
        code, _ = command([*ssh, 'cloud-init status --wait'], boot_end, check=False)
        if code == 0:
            break
        if code != 255:
            raise ValueError(f'Turn stage failed with status {code}')
        time.sleep(0.25)
    else:
        raise TimeoutError('Guest did not boot within120seconds')
    return ssh


def prepare(resource):
    directory = turn_directory(resource)
    request = request_identity(json.loads((directory/'request.json').read_text()), resource)
    deadline = request['deadline']
    private_packages = [name for name in PACKAGE_SHA512 if (directory/name).is_file()]
    if 'ci' not in request and 'ui.tgz' not in private_packages:
        raise ValueError('Reviewed private dependency bytes are required')
    command(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', str(directory/'key')], deadline)
    public = ' '.join((directory/'key.pub').read_text().split()[:2])
    memory = {'guestMemoryMiB':request['guestMemoryMiB']} if 'guestMemoryMiB' in request else {}
    preparation = host.create({'resourceId': resource, 'deadline': deadline, 'sshPublicKey': public, **memory})['preparation']
    ssh = wait_for_guest(directory, deadline)
    with (RECIPE/'guest-tools.sh').open('rb') as source:
        command([*ssh, 'bash -s -- --check' if preparation == 'prebuilt' else 'bash -s'],
                min(deadline, int(time.time()*1000)+360000), stdin=source)
    if preparation == 'prebuilt':
        with (RECIPE/'runner-tools.sh').open('rb') as source:
            command([*ssh, 'bash -s -- --check'], deadline, stdin=source)
    command([*ssh, 'mkdir -p /work/source /work/private /opt/waitron-disposable'], deadline)
    if 'ci' in request:
        runtime = [(RECIPE/'guest-exec.py','/opt/waitron-disposable/guest-exec.py')]
        if preparation != 'prebuilt':
            runtime.append((RECIPE/'runner-tools.sh','/opt/waitron-disposable/runner-tools.sh'))
        for source_path, target in runtime:
            with source_path.open('rb') as source:
                command([*ssh,'cat > '+target],deadline,stdin=source)
        if preparation != 'prebuilt':
            command([*ssh,'bash /opt/waitron-disposable/runner-tools.sh'],min(deadline,int(time.time()*1000)+180000))
        (directory/'prepared').touch(exist_ok=False)
        return
    for source_path, target in [(RECIPE/'snapshot.py', '/opt/waitron-disposable/snapshot.py'),
                                (RECIPE/'guest-exec.py', '/opt/waitron-disposable/guest-exec.py'),
                                (directory/'source.tar', '/work/source.tar'),
                                *[(directory/name, '/work/private/'+name) for name in private_packages]]:
        with source_path.open('rb') as source:
            command([*ssh, 'cat > '+shlex.quote(target)], deadline, stdin=source)
    command([*ssh, 'python3 /opt/waitron-disposable/snapshot.py extract /work/source.tar '+
             shlex.quote(request['snapshot'])+' /work/source'], deadline)
    command([*ssh, 'cd /work/source && export CI=true npm_config_store_dir=/work/pnpm-store npm_config_prefer_offline=true; '
             'pnpm store add '+' '.join('/work/private/'+name for name in private_packages)+' && pnpm install --frozen-lockfile'],
            min(deadline, int(time.time()*1000)+180000))
    (directory/'prepared').touch(exist_ok=False)


def execute(resource, ci_stream=None):
    directory = turn_directory(resource)
    request = request_identity(json.loads((directory/'request.json').read_text()), resource)
    if not (directory/'prepared').is_file() or not host.observation(resource)['running']:
        raise ValueError('The exact turn must be prepared and running')
    if request['deadline']-10000 <= int(time.time()*1000):
        raise ValueError('Insufficient command completion readback budget')
    nonce = secrets.token_hex(16)
    if 'ci' in request:
        command([*guest_ssh(directory),'sha256sum --check --status /opt/waitron-tools/runner-listener.sha256'],request['deadline'])
        if ci_stream is None:
            raise ValueError('CI credentials require the memory-only channel')
        raw=ci_stream.read(65537)
        if len(raw)>65536:
            raise ValueError('CI credential input byte limit exceeded')
        credentials=json.loads(raw)
        if not isinstance(credentials,dict) or set(credentials)!={'jitconfig'} or not isinstance(credentials['jitconfig'],str) or not 1<=len(credentials['jitconfig'])<=64000:
            raise ValueError('Invalid CI credential input')
        payload={'deadline':request['deadline']-10000,'nonce':nonce,'jitconfig':credentials['jitconfig']}
        code,_=command([*guest_ssh(directory),'python3 /opt/waitron-disposable/guest-exec.py '+shlex.quote(resource)+' --ci'],
                       request['deadline'],stdin=io.BytesIO(json.dumps(payload).encode()),check=False)
    else:
        with (directory/'command.json').open('x') as output:
            json.dump({'argv': request['argv'], 'deadline': request['deadline']-10000, 'nonce': nonce}, output)
        with (directory/'command.json').open('rb') as source:
            code, _ = command([*guest_ssh(directory),
                               'env CI=true npm_config_store_dir=/work/pnpm-store npm_config_prefer_offline=true '
                               'python3 /opt/waitron-disposable/guest-exec.py '+shlex.quote(resource)],
                              request['deadline'], stdin=source, check=False)
    if code != 0:
        raise ValueError('Execution channel did not confirm guest completion')
    if 'ci' in request:
        command([*guest_ssh(directory),'sha256sum --check --status /opt/waitron-tools/runner-listener.sha256'],request['deadline'])
    _, raw = command([*guest_ssh(directory), 'cat /run/waitron-disposable/result.json'],
                      request['deadline'], capture=True)
    receipt = json.loads(raw)
    if (not isinstance(receipt, dict) or set(receipt) != {'resourceId', 'nonce', 'code'} or
            receipt['resourceId'] != resource or receipt['nonce'] != nonce or
            type(receipt['code']) is not int or not 0 <= receipt['code'] <= 255):
        raise ValueError('Invalid or replayed guest completion nonce')
    host.write_json(directory/'result.json', {'resourceId': resource, 'code': receipt['code']})
    return 0


def result(resource):
    receipt = json.loads((turn_directory(resource)/'result.json').read_text())
    if (not isinstance(receipt, dict) or set(receipt) != {'resourceId', 'code'} or
            receipt['resourceId'] != resource or type(receipt['code']) is not int or not 0 <= receipt['code'] <= 255):
        raise ValueError('Invalid trusted host completion')
    return receipt


def inspect(resource):
    observed = host.observation(resource)
    observed['controlPresent'] = (CONTROL/resource).exists()
    operation = host.service_state(resource+'-operation')
    observed['operationPresent'] = not operation['absent']
    observed['absent'] = observed['absent'] and not observed['controlPresent'] and operation['absent']
    return observed


def destroy(resource):
    # Closure precedes stop: even a delayed service start must refuse this generation.
    operations.fence(OPERATIONS, resource)
    for suffix in ('transfer-expiry', 'expiry'):
        stop_timer(resource, suffix)
    if not host.service_state(resource+'-operation')['absent']:
        host.run('systemctl', 'stop', resource+'-operation.service', timeout=15)
    if not host.service_state(resource+'-operation')['absent']:
        raise ValueError('Owned operation still present; slot quarantined')
    observed = host.destroy(resource)
    if not observed['absent']:
        raise ValueError('Owned VM cleanup remains uncertain')
    directory = CONTROL/resource
    if directory.exists() or directory.is_symlink():
        turn_directory(resource)
        shutil.rmtree(directory)
    return inspect(resource)


def stop_timer(resource, suffix):
    unit = resource+'-'+suffix+'.timer'
    host.run('systemctl', 'stop', unit, check=False, timeout=10)
    result = host.run('systemctl', 'show', unit, '--property=ActiveState', timeout=10)
    if result.stdout.strip() != 'ActiveState=inactive':
        raise ValueError('Owned deadline timer did not stop')


def arm_expiry(resource, deadline, suffix):
    if (OPERATIONS/resource/'closed').exists():
        raise ValueError('This resource generation is closed')
    now = int(time.time()*1000)
    if type(deadline) is not int or not now < deadline <= now+MAX_TURN_MS:
        raise ValueError('Invalid server cleanup deadline')
    # The longer turn timer is installed before the short transfer timer stops.
    # A controller/worker death during the handoff therefore retains a watchdog.
    host.write_json(operations.directory(OPERATIONS, resource)/(suffix+'.json'),
                    {'resourceId': resource, 'deadline': deadline,
                     'bootId': Path('/proc/sys/kernel/random/boot_id').read_text().strip()})
    host.run('systemd-run', '--quiet', '--collect', '--unit='+resource+'-'+suffix,
             '--on-calendar=@'+str((deadline+999)//1000), '--timer-property=AccuracySec=1s',
             '--timer-property=RandomizedDelaySec=0', '--property=Type=exec',
             '--property=RuntimeMaxSec=115', '--property=TimeoutStopSec=5',
             '--property=KillMode=control-group',
             sys.executable, '-B', str(RECIPE/'session.py'), '_cleanup', resource)


def stage(mode, resource):
    if mode in ('transfer','transfer-ci'):
        arm_expiry(resource, int(time.time()*1000)+120000, 'transfer-expiry')
        request = (receive_ci if mode=='transfer-ci' else receive)(CONTROL, resource, sys.stdin.buffer)
        arm_expiry(resource, request['deadline'], 'expiry')
        stop_timer(resource, 'transfer-expiry')
        print(json.dumps({'received': True, 'resourceId': resource, 'snapshot': request['snapshot']}))
    elif mode == 'prepare':
        prepare(resource)
    elif mode in ('execute-v2','execute-ci'):
        return execute(resource,sys.stdin.buffer if mode=='execute-ci' else None)
    else:
        raise ValueError('Unknown owned stage')
    return 0


def supervise(mode, resource):
    now = int(time.time()*1000)
    if mode in ('transfer','transfer-ci'):
        deadline = now+120000
    else:
        request = request_identity(json.loads((turn_directory(resource)/'request.json').read_text()), resource)
        deadline = request['deadline']
    # The service owns all host children independently of the SSH channel. systemd
    # binds the unit to this unique resource generation and kills the whole group.
    argv = ['systemd-run', '--quiet', '--wait', '--pipe', '--collect', '--service-type=exec',
            '--unit='+resource+'-operation', '--property=KillMode=control-group',
            '--property=TimeoutStopSec=5', '--property=SendSIGKILL=yes',
            '--property=RuntimeMaxSec='+str(max(1, (deadline-now)//1000)),
            sys.executable, '-B', str(RECIPE/'session.py'), '_worker', mode, resource]
    return subprocess.run(argv).returncode


def main():
    import startup
    if os.geteuid() != 0 or not Path('/dev/kvm').is_char_device():
        raise ValueError('Dedicated root KVM host required')
    if len(sys.argv) in (2,3) and sys.argv[1] == 'health':
        memory = host.guest_memory_mib(int(sys.argv[2])) if len(sys.argv)==3 else None
        healthy = startup.ready()
        fits = healthy
        if healthy:
            try:
                with host.locked():
                    if memory is None:
                        host.capacity()
                    else:
                        host.capacity(memory_mib=memory)
            except host.MemoryBusy:
                fits = False
            except (OSError,ValueError):
                healthy = False
                fits = False
        print(json.dumps({'healthy': healthy, **({} if memory is None else {'fits':fits})}))
        return 0
    if len(sys.argv) == 3 and sys.argv[1] == '_cleanup':
        resource = resource_id(sys.argv[2])
        print(json.dumps(destroy(resource)))
        return 0
    if len(sys.argv) == 4 and sys.argv[1] == '_worker':
        mode, resource = sys.argv[2:]
        startup.require_ready()
        with operations.owned(OPERATIONS, resource):
            return stage(mode, resource)
    if len(sys.argv) != 3:
        raise ValueError('Usage: session.py transfer|prepare|execute-v2|result|inspect|destroy RESOURCE')
    mode, resource = sys.argv[1:]
    resource_id(resource)
    if mode in ('transfer', 'transfer-ci', 'prepare', 'execute-v2', 'execute-ci'):
        startup.require_ready()
        return supervise(mode, resource)
    elif mode == 'destroy':
        argv = ['systemd-run', '--quiet', '--wait', '--pipe', '--collect', '--service-type=exec',
                '--unit='+resource+'-cleanup', '--property=KillMode=control-group',
                '--property=TimeoutStopSec=5', '--property=RuntimeMaxSec=115',
                sys.executable, '-B', str(RECIPE/'session.py'), '_cleanup', resource]
        return subprocess.run(argv).returncode
    elif mode == 'inspect':
        print(json.dumps(inspect(resource)))
    elif mode == 'result':
        print(json.dumps(result(resource)))
    else:
        raise ValueError('Unknown turn operation')
    return 0


if __name__ == '__main__':
    def interrupted(signum, frame):
        raise KeyboardInterrupt()
    for signum in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(signum, interrupted)
    try:
        sys.exit(main())
    except (BlockingIOError, host.MemoryBusy) as error:
        print(str(error), file=sys.stderr)
        sys.exit(75)
    except KeyboardInterrupt:
        sys.exit(143)
    except (TimeoutError, subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        sys.exit(124)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(125)
