import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from pypdf import PdfReader
from test_wf02 import box, capture
from wf import cote_views
from wf.capture import normalize
from wf.render import render

ROOT = Path(__file__).resolve().parents[1]


class F3CoteDimensionTests(unittest.TestCase):
    """F3 uses the Export Cote 'Vederi — modul' dimensions: chain + overall, no module names."""

    def test_standard_scale_only_when_near_the_fit(self):
        self.assertEqual(cote_views.common_scale(1/24), 1/25)
        self.assertAlmostEqual(cote_views.common_scale(1/33.1), 1/33.1)
        self.assertLessEqual(cote_views.common_scale(1/24.8888), 1/24.8888)

    def test_uses_export_cote_code(self):
        folder = Path(cote_views.cote()['folder'])
        self.assertTrue((folder / 'model_views.py').is_file())
        self.assertEqual(cote_views.cote()['fmt'](500.0), '500')

    def test_two_cabinets_give_chain_and_overall(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400), box(500, 0, 0, 500, 800, 400)]))
        settings = json.loads((ROOT / 'resources/typography.json').read_bytes())
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'f3.pdf'
            report = render(path, source, geo, ['03'], settings, ROOT)
            text = PdfReader(path).pages[0].extract_text()
        front = report['03']['projections']['front']['annotations']
        self.assertEqual(front['horizontal']['chain'], ['500', '500'])
        self.assertEqual(front['horizontal']['overall'], '1000')
        self.assertEqual(front['vertical']['overall'], '800')
        self.assertIn('Export Cote', front['source'])
        for value in ('500', '1000', '800'):
            self.assertIn(value, text)
        # Every view keeps its dimensions inside its own box (below and left of the drawing).
        for key, view in report['03']['projections'].items():
            slot = view['slot']
            region = report['03']['boxes'][key]
            self.assertGreaterEqual(slot['x'] - region['x'], cote_views.RESERVE[0] - 1e-6)
            self.assertGreaterEqual(region['top'] + region['height'] - slot['top'] - slot['height'],
                                    cote_views.RESERVE[3] - 1e-6)


if __name__ == '__main__':
    unittest.main()
