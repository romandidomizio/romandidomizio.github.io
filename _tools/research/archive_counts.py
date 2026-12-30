"""Reconcile array lengths after the protocol freeze, without scoring or loading models."""
from hashlib import file_digest
from pathlib import Path
import sys
from zipfile import ZipFile

from numpy.lib.format import read_array_header_1_0, read_magic

from dataset import PINS, PROTOCOL, SOURCE, WINDOW

RUN = 'data/data/2018-05-19_15.00.10/'


def length(archive, member):
    with archive.open(member) as stream:
        if read_magic(stream) != (1, 0):
            raise ValueError('Unexpected .npy version')
        shape, _, _ = read_array_header_1_0(stream, max_header_size=1024)
    return shape[0]


def counts(path):
    spec = SOURCE['archive']
    with path.open('rb') as stream:
        if path.stat().st_size != spec['bytes'] or file_digest(stream, 'sha256').hexdigest() != spec['sha256']:
            raise ValueError('Use the pinned archive from the reproduction guide.')
        stream.seek(0)
        with ZipFile(stream) as archive:
            channels = sorted(set(PINS) - set(PROTOCOL['excludeUnannotated']))
            total = archived = 0
            for channel in channels:
                raw = length(archive, f'data/data/test/{channel}.npy')
                predictions = length(archive, f'{RUN}y_hat/{channel}.npy')
                errors = length(archive, f'{RUN}smoothed_errors/{channel}.npy')
                if predictions != errors or raw - predictions != 260 or raw != PINS[channel]['test']['shape'][0]:
                    raise ValueError(f'Unexpected row counts on {channel}')
                total += raw
                archived += predictions
    return len(channels), total, archived, total - len(channels) * (WINDOW - 1)


if __name__ == '__main__':
    values = counts(Path(sys.argv[1]))
    print('Channels {}, test rows {}, archived forecast rows {}, MSL-1 endpoints {}'.format(*values))
