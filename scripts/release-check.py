"""Simulate a small region and an interrupted generation without touching R2."""
from pathlib import Path
from tempfile import TemporaryDirectory
import runpy

verify = runpy.run_path(str(Path(__file__).with_name('verify-release.py')))['verify']
with TemporaryDirectory() as tmp:
    root=Path(tmp)
    (root/'v1/1').mkdir(parents=True)
    (root/'LICENSE.txt').write_text('OpenStreetMap')
    (root/'coverage-v1.json').write_text('{"version":1,"tileVersion":1,"cellsPerDegree":20,"rows":{"1":[2]}}')
    sample=root/'v1/1/2.json'
    sample.write_text('{"version":1,"sections":[{"id":"a","line":[[0,0],[1,1]]}]}')
    verify(root,['1/2'])
    sample.unlink()
    try:
        verify(root,['1/2'])
    except ValueError:
        print('Tile sample and incomplete inventory checks passed')
    else:
        raise AssertionError('Missing tile accepted')
