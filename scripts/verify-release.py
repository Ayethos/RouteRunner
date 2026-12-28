"""Fail before any upload for malformed inventories or missing city samples."""
import json
import sys
from pathlib import Path


def verify(root, samples=('1250/6660', '1122/6624', '1043/6499', '1160/5917')):
    manifest = json.loads((root / 'coverage-v1.json').read_text())
    if [manifest.get(k) for k in ('version', 'tileVersion', 'cellsPerDegree')] != [1, 1, 20]:
        raise ValueError('Unsupported tile schema')
    files = [f'{row}/{column}' for row, cols in manifest['rows'].items() for column in cols]
    actual = {p.relative_to(root / 'v1').as_posix()[:-5] for p in (root / 'v1').glob('*/*.json') if p.stat().st_size}
    if len(files) != len(actual) or set(files) != actual or not actual:
        raise ValueError('Inventory mismatch')
    if 'OpenStreetMap' not in (root / 'LICENSE.txt').read_text():
        raise ValueError('Missing attribution')
    for key in samples:
        tile = json.loads((root / 'v1' / (key + '.json')).read_text())
        if tile['version'] != 1 or not tile['sections'] or not all(
                s['id'] and len(s['line']) >= 2 for s in tile['sections']):
            raise ValueError('Invalid sample ' + key)


if __name__ == '__main__':
    verify(Path(sys.argv[1]))
