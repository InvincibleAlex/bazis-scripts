import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from test_wf02 import box, capture
from test_wf04 import fixture, material
from wf.articles import catalog
from wf.capture import normalize
from wf.render import render

ROOT = Path(__file__).resolve().parents[1]


def margins(projection):
    (x0, y0), (x1, y1) = projection['paper_corners_mm']
    slot = projection['slot']
    return (min(x0, x1) - slot['x'], slot['x'] + slot['width'] - max(x0, x1),
            min(y0, y1) - slot['top'], slot['top'] + slot['height'] - max(y0, y1))


class F2CentringTests(unittest.TestCase):
    """F2 keeps the F1 drawing size but sits in the middle of its own page area."""

    def test_f2_drawing_is_centred_both_ways_at_f1_scale(self):
        source, geo = normalize(capture([box(0, 0, 0, 600, 720, 560), box(600, 0, 0, 600, 720, 560)]))
        settings = json.loads((ROOT / 'resources/typography.json').read_bytes())
        articles = catalog(fixture([material(code=str(i)) for i in range(8)]), None)
        with TemporaryDirectory() as tmp, patch('wf.materiality.texture_layer', lambda *a, **k: None):
            report = render(Path(tmp) / 'f2.pdf', source, geo, ['01', '02'], settings, ROOT,
                            articles=articles, f02=(geo, [], {'timings': {}}))
        f1, f2 = report['01']['projections']['iso'], report['02']['projections']['iso']
        self.assertAlmostEqual(f1['scale_mm_per_mm'], f2['scale_mm_per_mm'])
        left, right, top, bottom = margins(f2)
        self.assertAlmostEqual(left, right, places=6)
        self.assertAlmostEqual(top, bottom, places=6)
        self.assertGreater(f2['slot']['height'], f1['slot']['height'])
        self.assertEqual(f2['framing_reference'], 'F01 scale, centred on F02')


if __name__ == '__main__':
    unittest.main()
