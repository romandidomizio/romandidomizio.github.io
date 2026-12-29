"""Run the public lab tests. Optional inputs enable two independent reproductions."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
DATA = {
    'test/P-10.npy': '2a34698f41fd1a16324f26d86a9443f3c633e7554f524e53d4773b40ca83a52a',
    'labeled_anomalies.csv': '057ce2d6c8875982bf4e5404aefea14efdcbce413d80826d2b737c95b59b7539',
}
REFERENCE_TESTS = (
    'all browser decisions match scikit-learn',
    'local P-10 import matches all 243 windows and all 32 recorded edits',
    '48,600 tree votes and 5,589 one-feature substitutions agree with scikit-learn',
)


def run(args, env, capture=False):
    result = subprocess.run(args, cwd=ROOT, text=True, env=env, stdout=subprocess.PIPE if capture else None)
    if result.returncode:
        if capture:
            print(result.stdout)
        raise SystemExit(result.returncode)
    return result.stdout


def exercise(args, tmp):
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1', OMP_NUM_THREADS='1',
               OPENBLAS_NUM_THREADS='1', MKL_NUM_THREADS='1')
    for key in ('PYTHON_REFERENCE', 'SIGNAL_REFERENCE', 'P10_FILE'):
        env.pop(key, None)

    def python(*params):
        run([sys.executable, *params], env)

    print('Python', sys.version.split()[0], '· Node', run(['node', '--version'], env, True).strip(), flush=True)
    if args.coursework:
        data = args.coursework.resolve()
        for name, digest in DATA.items():
            source = data / name
            if (not source.is_file() or source.stat().st_size > 8_000_000 or
                    hashlib.sha256(source.read_bytes()).hexdigest() != digest):
                raise SystemExit('Expected the pinned AegisNav data file ' + name)
        refs = dict(PYTHON_REFERENCE=str(tmp / 'forest.json'), SIGNAL_REFERENCE=str(tmp / 'signal.json'),
                    P10_FILE=str(data / 'test/P-10.npy'))
        python('_tools/build_telemetry.py', data, '--check', '--reference', refs['PYTHON_REFERENCE'])
        python('_tools/signal_study.py', data, '--notebook', data.parent / 'anomaly_detection_final.ipynb',
               '--check', '--reference', refs['SIGNAL_REFERENCE'])
        env.update(refs)
    else:
        print('Coursework inputs absent. The two signal checks skip and the Python parity test is not registered.')

    python('_tools/verification/catalog_lint.py', '--check')
    files = sorted(p.relative_to(ROOT) for p in (ROOT / '_tools').glob('*.test.mjs'))
    if not files:
        raise SystemExit('No public tests found.')
    report = run(['node', '--test', '--test-reporter=tap', *files], env, True)
    print(report if args.verbose else '\n'.join(line for line in report.splitlines()
                                               if line.startswith('# ') and not line.startswith('# Subtest:')))
    if args.coursework:
        ran = re.findall(r'^ok \d+ - (.*)$', report, re.M)
        if any(title not in ran for title in REFERENCE_TESTS) or not re.search(r'^# skipped 0$', report, re.M):
            raise SystemExit('Missing reference result or unexpected skip. Run again with --verbose.')
        print('Verified Python parity, sample import and perturbations.')
    if args.research:
        python('-m', 'unittest', 'discover', '-s', '_tools/research')
        python('_tools/research/run.py', args.research.resolve(), '--check')
    else:
        python('_tools/research/test_public.py')
        print('Recounted recorded decisions. Supply --research for the full MSL-1 fit and calibration.')
    print('Provider inference, browser playback and production availability are outside this test.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--coursework', type=Path, help='Pinned AegisNav data folder beside the notebook')
    parser.add_argument('--research', type=Path, help='Pinned MSL-1 ZIP described in _tools/research/README.md')
    parser.add_argument('--verbose', action='store_true', help='Display every Node test')
    if sys.flags.optimize:
        parser.error('Run Python without optimization so all numerical assertions execute.')
    options = parser.parse_args()
    with TemporaryDirectory(prefix='portfolio-tests-') as folder:
        private = Path(folder).resolve()
        if private.is_relative_to(ROOT):
            parser.error('Use a temporary folder outside the site.')
        exercise(options, private)
