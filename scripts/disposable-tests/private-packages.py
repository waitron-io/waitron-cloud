#!/usr/bin/env python3
"""Prepare reviewed private package bytes on the Mac; no credential leaves it."""
import base64
import hashlib
import re
import sys
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import tarfile
import urllib.request
import urllib.error
import urllib.parse


def verify(path, integrity):
    if not isinstance(integrity, str) or not re.fullmatch(r'sha512-[A-Za-z0-9+/]{86}==', integrity):
        raise ValueError('Invalid package integrity')
    expected = base64.b64decode(integrity[7:], validate=True)
    with open(path, 'rb') as source:
        actual = hashlib.file_digest(source, 'sha512').digest()
    if actual != expected:
        raise ValueError('Package integrity mismatch')


# Only reviewed releases may use workstation authentication. Candidate lockfiles
# are never parsed into authenticated URLs on the Mac.
PACKAGES = [{
    'file': 'ui-core-0.1.0.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.1.0/d2467965338838c9162336c791083d10d56522c9',
    'integrity': 'sha512-MzgeKuubpLe6LPEL1M6hZgWDuNSBeyQNVGnzw/J29UwKeZ/6nTKD8k/H1nrSMeOx95C/3f34eNYQtbMM8P+2ng=='
}, {
    'file': 'ui-core-0.2.1.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.1/04b5f4e9e2d872e3b1e955211bc64290beb28f58',
    'integrity': 'sha512-SzF5SF/NXCVkOwVIS9XLcVr1vQ6EOF14QHqqXs4QXRwG9dWdp3HBY1JTubRA8+Ygpx0z9Y8M0RE37Dliduy59w=='
}, {
    'file': 'ui-core-0.2.10.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.10/6faef69b33f70d64c1d00952bec813891892a18e',
    'integrity': 'sha512-Q8pKTZfC6K9M9Y1ZWfugy+j8A7fqLcwoc/BALmwBi/5b1fQud690WZXFfoFbgBR1768Ffr+90qHreGq+7UUwPw=='
}, {
    'file': 'ui-core-0.2.30.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.30/7ea571c6a407a83e7b513020f086929dcb9b15fa',
    'integrity': 'sha512-1PhncKtXnoXOLDGoGNRlUuYkF5kHrorjEUxkO7c7ZKAD3uLYtwPA/no5wSBid+WGjTuZQz/pWmWYmqXLvHC6AQ=='
}, {
    'file': 'ui-core-0.2.34.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.34/43f624221a8a7499dea2d9d49a93237f16b6ecca',
    'integrity': 'sha512-59/NOGjBOVcOoS6+/yR0c/5caZe3ZfC7lSfnFExs8fcmHMIXcJVRsbVmLNxAwB2Nn6IVzKI8jmeXi9aiSNXxgw=='
}, {
    'file': 'ui-core-0.2.45.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.45/5065de6d3dff095336b4c41d55b1ad69515393a2',
    'integrity': 'sha512-a3Y06SKZ3ImEvyEdi4vGV5KNVLpU14j6o/t4Bi9NnJCMftmR3SGW2SqupEmpbymrz5Rgq2dka5HBxQbwIvDjXQ=='
}, {
    'file': 'ui-core-0.2.55.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.55/9cedf7a7dd65c043e60ef0eb7cd491ca189b103d',
    'integrity': 'sha512-MdUvSJXvgqnbIu5hhrnyH5PyMcpMgpar9xDsiMl19okYk7BEko+h4UjX81NT8q8q9NvpBgV3a7bN/ku0YPl6bQ=='
}, {
    'file': 'ui-core-0.2.80.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.80/8510261f15481e4c2aeba66906df775304a934b8',
    'integrity': 'sha512-b9UNEcje+j0ICW3Npumm6Aau4vmgghU7TIVg0ukJZtrhttd4nwuX/PeiBqOSYVMD0R8xFxVzPwcV0vWPSMPMwg=='
}, {
    'file': 'ui-core-0.2.90.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.90/76182b120ae4105e52c1724a7b9ba2805378c7fb',
    'integrity': 'sha512-th3YK/ZUpXDhqoSfXQKmSBmOIyIb7WD8LT+IUIDxj0mUYKN4D1Ei4LUJ7gLjoZhVVB2opoJtQSfeOcaHrMwkOw=='
}, {
    'file': 'ui-core-0.2.110.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.110/73892fd60a2654cab136ca447cedba09b6cb4cdc',
    'integrity': 'sha512-PipDRYiLUpV3f3nTZqQspt4UG2YRIHPQUYnjm8uKXda/dLl+7edhWPP/dLbXvfYMk4hANtBgR0eIyoMpPUQvcQ=='
}, {
    'file': 'ui-core-0.2.133.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.133/824d1ddf137042bbacec2f17eec9d94d4858300e',
    'integrity': 'sha512-XjvxywM4/QVcXAS1Vz9kKfa8OuyWa11LZBRjBNnpemJgabw7xTzHHKeunF8JL6kk50v9F4j2tcW2yUzIADa8zQ=='
}, {
    'file': 'ui-core-0.2.161.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.161/833b356222e7603e9947c7aa579c1b9940ab3cce',
    'integrity': 'sha512-jkjDdLhfoDGEajgplxHy4VBKX+JjLaCpIh4No9jUHPj2RHfGK+MXVUbHMrkqWFRIrnO7mWS3gLTtdUzj5P9l9w=='
}, {
    'file': 'ui-core-0.2.163.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.163/96ca54f521dd5c1a172f80a50dc28a3765eae142',
    'integrity': 'sha512-yzLo9da3vZH9w9goAtRJBuztrPfXbP1B57gZN4UrjWP7DXiOkkqu9kBPOACjACOdLC13aUt3KFkB7Fi26Ix0xg=='
}, {
    'file': 'ui-core-0.2.174.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.174/beea2533090139f49e287c0a774acc5911d6dac9',
    'integrity': 'sha512-UZt3L0r7BrRFEy9Huw8PwmDAHC9tm4PJLVrthSwqh/Vm+CN/ieWM7AAyGBDtjmA58ZAj89hqFFoPPrQWbl2GxA=='
}, {
    'file': 'ui-core-0.2.177.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.177/66db7904371f6309aa54f7bba5ba99d6b384fec5',
    'integrity': 'sha512-iyjDrKtlCQdW2N3c82sY/OYIDCWQ9pG0CaJA/QLGXRXt+/kxp82WBbadriQigLNNtTPAA7poALjMSb08yjoK+g=='
}, {
    'file': 'ui-core-0.2.181.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.181/b2f88941897bd78e90b6c06309c0de7454f7c796',
    'integrity': 'sha512-gGwSlYHiwmFO3CLIWIDfwXkHmEObj8mSEnTxNfXHcW7adZgO1RdG4o8kSjwp2wDWsB+G5BNihRjUC364Vl5J4w=='
}, {
    'file': 'ui-core-0.2.187.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.187/135c09328013dc9d050fd48a7af93bc9d90b28b4',
    'integrity': 'sha512-jkc7i+2/n9Ah021ctPFUS2jLuZ8Fm1nO3OneDEGSbw6XcKWy66eS3smanMV5jcZjNwwXhZpYmek6jxXWRSitOw=='
}, {
    'file': 'ui-core-0.2.191.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.191/d4b9430c717fe42b97ae4210bbdfd1a54ebcaf1f',
    'integrity': 'sha512-C2JwPUDnAPUY9WAwlT7+48j455nGXXJtUZggH7wY1FT8UtU6UGbrAcsVm5u4KamRLtuGMHWCqjgX1IgbIa/dRQ=='
}, {
    'file': 'ui-core-0.2.195.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.195/e56da0e5a06ec6ca6644ab1bbf202f4f5ad36697',
    'integrity': 'sha512-QQCA/SzL6qx0meRPxBVTCAT5ZW8b2gIpuLxMpYRdioLzq88p1ubK4kcBxwQNnDDJ+sSogFEWyUbksz0/sol9Ng=='
}, {
    'file': 'ui-core-0.2.197.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.197/4b919fa20169d54b978248d04d32a4cc4d36ffa0',
    'integrity': 'sha512-RhFXl4O7frb8xa3mbqKXuHD6A/QCRxeG2uOK5Z+Gs2+088pr3zVsijWwOMqMdCvIbUFpDOJyLPJhFAJ2kwhsRA=='
}, {
    'file': 'ui-core-0.2.201.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.201/e97873baf0d2d2e079be7061163b33ffac72148f',
    'integrity': 'sha512-I7EzMml4K8qcb8wB2ZfG9oV8IE57wdJUNj7VpLEftrEtt3WboOVkvOHK4KDeNECfrEblitjOlsHKfBXglz6tYQ=='
}, {
    'file': 'ui-core-0.2.202.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.202/3912d8cbe056d3792f09f0e08cc30370b54be5f9',
    'integrity': 'sha512-lBVYG6+d0a/P4+xL41e5Y/DYW/YtXitjB31wRWBOv9LJOcpf+Q4NpGrJ0Mk7rZLk4YAEyzF40H3KTXJwg2Oe7Q=='
}, {
    'file': 'ui-core-0.2.203.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/ui-core/0.2.203/c44788059b40f045becd9c67597e7a9db4479c40',
    'integrity': 'sha512-UDO3BEEPBksL/rXG3vmdtYx0ag03hFTY+8hoyl/kWiI865VtBJv7yglLn1021mEzEucnrk7A4xpO6ZwzRgWVoA=='
}, {
    'file': 'contract-0.2.9.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.9/9a5a01d89bf30a5df255f2c22ca0116d99da5508',
    'integrity': 'sha512-L69COV7C5WiqiuyVGfICKwnK0irYLClis8AKCtDnIJtTiOByROrnu8rnbc2YFCFwQ98MdGr5BPeyW9Wk2VRY3g=='
}, {
    'file': 'contract-0.2.14.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.14/e7278ff5d7a629b892280a0d4ee7ae7a5652bce5',
    'integrity': 'sha512-bSvM7Sha3SPtWvqRrUzsLa7qijIIR3e984z6frGLZFHIG6yyH0l5JsPR6cJpyFcD3rqC2ogtMjm86D2kq4KyZQ=='
}, {
    'file': 'contract-0.2.16.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.16/7fdf1ddd588770af491c0ca80786ddcbd1dcee80',
    'integrity': 'sha512-R+3qPQL3EUsEDECu56WaHKEu/ADdv2didGwwyf0pg7RPzkvQ0ATJCjpdIYccziCjZY7On76WA2VhPPoks/6JDg=='
}, {
    'file': 'contract-0.2.33.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.33/0bf4f9af200e36d81f77a2f77b68973c8c69c1f4',
    'integrity': 'sha512-i72eqk3zl3KYPhxTOoJB/nLYomElqFEbUGucgKOvWntWKF8gkKAUKCXTw71/9SinSyIUr4qD/prf/i2u4jC3SA=='
}, {
    'file': 'contract-0.2.34.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.34/da2cdf9a56548a30c2d2433c15cffd67ee33ffc2',
    'integrity': 'sha512-NG/3JC8GYBYFasH4puaZHl2X3H3R7RVXhqgs8yPz3JgbGX3VjTWl9eVK/yL4yL8+gqdMcWF4kqwYP8+xV87lMw=='
}, {
    'file': 'contract-0.2.37.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.37/ac24a38df6c0de79469937399a1b0e43c5640941',
    'integrity': 'sha512-5V7Yr/pXFFPIrLr0HmtWvEjr/QzNsq/BKXg1Ibmu+V0XLYPn+Lu5z/d6HOkPpPBoiBSXk0WpPXkwoyPW2RxmIQ=='
}, {
    'file': 'contract-0.2.42.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.42/f4c4472677aa5a1272b3a48bc86b04ead2909fa0',
    'integrity': 'sha512-I8sbUouB8rxGntiyZwfD5Gaf0KqoPS9/nsNgIj7nEg6eFu7E7DuZ2CC8suzfU1e9iru8HPI9SLUMru/UiECXig=='
}, {
    'file': 'contract-0.2.45.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.45/d83cb1be7893bda753439a88177154538422c618',
    'integrity': 'sha512-VK/eiYddQU3VfjsdgTxjmAQXcbjt33jBwp+8Flxc+dSQoXtlfXq9EApmPrppm28JiduYVM288efEBLTZ8qMTpQ=='
}, {
    'file': 'contract-0.2.55.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.55/4f40697edf04c4fc4ec56b6dc6b355faa1b62d22',
    'integrity': 'sha512-8nC9w4l5pnZP/vBG1Whn+g+69pcY4UZrLb47ZtmrEOCMFabwlmct39s457S32habf2TqXwMheHmTX4H/U5w5SA=='
}, {
    'file': 'contract-0.2.86.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.86/daa09a189841f30a9d28609c068bbfef71d4a519',
    'integrity': 'sha512-l2ggEKB4q466TVD3le4e1D8vxAa7Dvc++b8izoCuMNlFU+ALY/jOnpW3hqI1cGhhKS72zqzA4LbQOzIFCx7P5A=='
}, {
    'file': 'contract-0.2.91.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.91/9206029ce87f3ecf9671da39720eb6531d6129b4',
    'integrity': 'sha512-33+N2iacSlhLuWZmjjk5cGxyBbPf2gOCislxxVfBDx3V7bDMej8y5+YwekK74Fr37c+jw9YA6UoECag7u7TiJg=='
}, {
    'file': 'contract-0.2.96.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.96/493b397929f636cbc4664dd5e8b8d9254feb790c',
    'integrity': 'sha512-NhGGJ4ac6rUYbX1OL26PJpMG8O01aT0IuHLIJvZqrfSr0QI/awj+m/777/g1898dBDl4RPaf0wMIi2IitxtXYg=='
}, {
    'file': 'contract-0.2.104.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.104/6f920d4b53c0c7341e189e1cbd9f364148b600e6',
    'integrity': 'sha512-S+wY7GAyYYfzCncVxZzYV+rwO/bRpFYT2F12SOafw/XNjjBY5wxeS5J9OeIP1xIiLP+Da4a/Bl/M5eYCv9nYmA=='
}, {
    'file': 'contract-0.2.110.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.110/73f62304b5b70db60d0042420154b9a93140e320',
    'integrity': 'sha512-SmdgMOj4dH7kpjk9jNK4UH9lK6xWa9cY6evA+tJKnCR6iDj4ebCZvbvDq+Ax7Yg64FZu9/Ezauu4Q7td+nMA+g=='
}, {
    'file': 'contract-0.2.127.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.127/2bd2881a76b0d7e311d56be4b781ab358c04070b',
    'integrity': 'sha512-i+Rgi2H5XlDWpkeT7z1EEXZDDLlZuVAs0LxcWCiiCQaXADPnFjp8rMLjCliSxHwSLVmJW3D0yvfC8kiPSenSNQ=='
}, {
    'file': 'contract-0.2.130.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.130/5214e3161e7bcbe801d1ce5ae9ae63ea14e32b97',
    'integrity': 'sha512-sjsN1Qg3aoUNrZXv6JvPwG0WftC1jhQCXB2UciktcahlpSEGx8dxUZugMWTEIQ5Ay/RsQMn6x4jphTGQLExEyA=='
}, {
    'file': 'contract-0.2.158.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.158/b7f2d61d71d24330f8524b749402af66f425a2b7',
    'integrity': 'sha512-c3sn8c2k8uB5nzIQhb5MJnOJXqnBcTekpeXA8AsFmCxc9KMo9PkHhyFTpilGlDNw0tBuiyTa0Ojs0s1JGCtM6g=='
}, {
    'file': 'contract-0.2.163.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.163/ce754951bbe1f46aa62e994ed7b0099851463454',
    'integrity': 'sha512-byY1QoQKtfxRx7GwlNC/dmQhjWWUeW6rDJC2X04T2P4/H2uatt3AKFBbOos1bCEnFxr3NYVeCsJdVnVGo/VtIg=='
}, {
    'file': 'contract-0.2.165.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.165/635de997a8df63fa613117644d277a6c0147aae7',
    'integrity': 'sha512-crIaokVu4ON30sZKTsNgsCqy0xIO5d51YGngpaa7SboiQh2W00aCOLZruj7rLLi708h9gV35HtlVAiPnT/ewtQ=='
}, {
    'file': 'contract-0.2.181.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.181/4873db4989d3d457f918d6ba93038e37388c9448',
    'integrity': 'sha512-7/sV6Gm1kSsPBSM99I+CkP5XXnp14uucoZwp0A9buKJ2wvypWPfTkfvN50dlZ7Vi6klPyFLAAKOp/AphuFAYiA=='
}, {
    'file': 'contract-0.2.187.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.187/87608ab1d8a95e7db9803ea9dee6ef2ebc5958e5',
    'integrity': 'sha512-hSlGXijnBCiNepT7Lts0zTUy7qJ7mnY8+fpQVMWK/qsi4GMiQuyjJOC9k1gawxuSwacaRA3ChFEXqZFwFuDxBg=='
}, {
    'file': 'contract-0.2.191.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.191/8aaadcf25ae737a99298d59417758a86bbe38528',
    'integrity': 'sha512-uGaL8xxPDaERR3utxoSRkI4O6NCaOt4BtRhgdYVGd9frsZFPVBuExW0XWn8iTxkaZlkbBl7LHIq3QiPSFcImNQ=='
}, {
    'file': 'contract-0.2.195.tgz',
    'url': 'https://npm.pkg.github.com/download/@waitron-io/contract/0.2.195/baef19c5cb4f9e91d20087b81d2100df0a740b62',
    'integrity': 'sha512-Fd+bOoasHaDwH2KeZxoKmMgAyJs1ClyWRue3S2T4jcZ0Fo5ebcAOd3Mpm5dO37twr+VOkd0kgOySWW3xgp3RjA=='
}]


def select(snapshot):
    with tarfile.open(snapshot, 'r:') as archive:
        members = [member for member in archive if member.name == 'pnpm-lock.yaml']
        if len(members) != 1 or not members[0].isfile() or members[0].pax_headers or not 0 < members[0].size <= 8*1024*1024:
            raise ValueError('Captured snapshot needs one bounded regular lockfile')
        lock = archive.extractfile(members[0]).read().decode('utf8')
    pins = set((integrity,url) for integrity,url in re.findall(
        r'resolution: \{integrity: (sha512-[^,}]+), tarball: ([^}]+)\}',lock)
        if 'npm.pkg.github.com' in url)
    approved = {(package['integrity'],package['url']):package['file'] for package in PACKAGES}
    if not pins or not pins <= approved.keys():
        raise ValueError('Captured lockfile needs approved private releases; missing or unknown pins refused')
    files = [package['file'] for package in PACKAGES if (package['integrity'], package['url']) in pins]
    names = [name.rsplit('-', 1)[0] for name in files]
    if names.count('ui-core') != 1 or len(names) != len(set(names)):
        raise ValueError('Captured lockfile needs one UI release; mixed private versions refused')
    return files


class RefuseRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, newurl):
        parsed = urllib.parse.urlsplit(newurl)
        if parsed.scheme != 'https' or parsed.netloc != 'pkg-npm.githubusercontent.com':
            raise ValueError('Unapproved package redirect origin')
        # Construct a new request rather than carrying Authorization or cookies
        # to GitHub storage. The short-lived signed URL is its only authority.
        return urllib.request.Request(newurl)


def fetch(destination, filenames=None):
    selected = PACKAGES if filenames is None else [package for package in PACKAGES if package['file'] in filenames]
    if filenames is not None and (not filenames or len(filenames) != len(set(filenames)) or {package['file'] for package in selected} != set(filenames)):
        raise ValueError('Usage: fetch requires reviewed private package filenames')
    target = Path(destination)
    target.mkdir(mode=0o700)
    try:
        token = subprocess.check_output(['gh', 'auth', 'token', '--hostname', 'github.com'],
                                        text=True, timeout=10).strip()
        if not token or any(c in token for c in '\r\n'):
            raise ValueError('Package authentication unavailable')
        opener = urllib.request.build_opener(RefuseRedirect())
        for package in selected:
            # Fail closed if a future pin accidentally changes the credential origin.
            if not re.fullmatch(r'https://npm\.pkg\.github\.com/download/@waitron-io/[A-Za-z0-9_.-]+/[0-9]+\.[0-9]+\.[0-9]+/[a-f0-9]{40}', package['url']):
                raise ValueError('Unapproved authenticated package origin')
            request = urllib.request.Request(package['url'], headers={'Authorization': 'Bearer ' + token})
            end = time.monotonic() + 60
            path = target / package['file']
            size = 0
            with opener.open(request, timeout=15) as response, path.open('xb') as output:
                while True:
                    if time.monotonic() >= end:
                        raise ValueError('Package download deadline exceeded')
                    data = response.read(65536)
                    if not data:
                        break
                    size += len(data)
                    if size > 64 * 1024 * 1024:
                        raise ValueError('Package download byte limit exceeded')
                    output.write(data)
                output.flush()
                os.fsync(output.fileno())
            verify(path, package['integrity'])
        (target / 'manifest.json').write_text(json.dumps(selected) + '\n')
        print(json.dumps({'packages': len(selected), 'directory': str(target), 'credentialsCopied': False}))
    except BaseException:
        shutil.rmtree(target)
        raise


if __name__ == '__main__':
    try:
        if len(sys.argv) == 4 and sys.argv[1] == 'verify':
            verify(sys.argv[2], sys.argv[3])
        elif len(sys.argv) == 3 and sys.argv[1] == 'select':
            print(json.dumps(select(sys.argv[2])))
        elif len(sys.argv) >= 3 and sys.argv[1] == 'fetch':
            fetch(sys.argv[2], sys.argv[3:] or None)
        else:
            raise ValueError('Usage: private-packages.py fetch NEW_DIRECTORY [REVIEWED_FILENAME...] | verify FILE INTEGRITY | select SOURCE_TAR')
    except (ValueError, OSError, tarfile.TarError, subprocess.SubprocessError, urllib.error.URLError) as error:
        print('Package download failed' if isinstance(error, urllib.error.URLError) else str(error), file=sys.stderr)
        sys.exit(1)
