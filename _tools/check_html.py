"""Check the root HTML pages locally with the pinned Nu HTML Checker and Java 17+."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import subprocess
import tarfile
from tempfile import TemporaryDirectory
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = 'https://registry.npmjs.org/vnu-jar/-/vnu-jar-26.12.22.tgz'
ARCHIVE_HASH = '1350f94d396a5efef624a887a7292737e37eb9b68fcdb4e09fcd32eec4ee984f'
JAR_HASH = '8698214009140805a6eecaebd0f978489814c7c7def7948fcbfa7fa4913c089b'


def download(path):
    with urlopen(PACKAGE, timeout=45) as response:
        data = response.read(32_000_000)
    if sha256(data).hexdigest() != ARCHIVE_HASH:
        raise SystemExit('Unexpected Nu checker archive.')
    with tarfile.open(fileobj=BytesIO(data), mode='r:gz') as package:
        path.write_bytes(package.extractfile('package/build/dist/vnu.jar').read())


def check(jar, warnings):
    if sha256(jar.read_bytes()).hexdigest() != JAR_HASH:
        raise SystemExit('Expected the pinned Nu checker JAR.')
    pages = sorted(ROOT.glob('*.html'))
    if not pages or any(p.is_symlink() or not p.is_file() for p in pages):
        raise SystemExit('Expected local HTML documents in the website root.')
    flags = [] if warnings else ['--errors-only']
    print(f'Checking {len(pages)} pages with Nu 26.12.22.', flush=True)
    return subprocess.call(['java', '-Xmx384m', '-jar', jar, *flags, *pages])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--jar', type=Path, help='Use an existing checker JAR offline')
    source.add_argument('--download', action='store_true', help='Fetch the pinned checker into temporary storage')
    parser.add_argument('--warnings', action='store_true', help='Include warnings, also for file-origin CSP checks')
    args = parser.parse_args()
    if args.jar:
        raise SystemExit(check(args.jar, args.warnings))
    with TemporaryDirectory(prefix='portfolio-html-') as folder:
        path = Path(folder).resolve()
        if path.is_relative_to(ROOT):
            parser.error('Choose a temporary directory outside the website.')
        download(path / 'vnu.jar')
        raise SystemExit(check(path / 'vnu.jar', args.warnings))
