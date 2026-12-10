import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from test_wf02 import box, capture
from test_wf08 import big
from test_wf13 import ROOT, settings
from wf import layout
from wf.capture import normalize
from wf.render import render


class SideMarginTests(unittest.TestCase):
    """One setting, pages.side_mm, sets the left and right margin of every page."""

    def test_margin_comes_from_typography(self):
        side = json.loads((ROOT / 'resources/typography.json').read_bytes())['pages']['side_mm']
        self.assertEqual(layout.LEFT, side)
        self.assertEqual(layout.WIDTH, 210 - 2 * side)

    def test_every_zone_uses_the_side_margin(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        with TemporaryDirectory() as tmp:
            report = render(Path(tmp) / 'margini.pdf', source, geo, ['01', '02', '03'], settings(), ROOT,
                            articles=big(), brand={'project': 'Proiect 1/10.12.2026',
                                                   'footer': {'left': ['Adresa'], 'right': [{'text': 'site'}]}})
        right = 210 - layout.LEFT
        for key, page in report.items():
            for name, b in {**page['boxes'], **page.get('item_boxes', {})}.items():
                self.assertGreaterEqual(b['x'], layout.LEFT - 1e-6, f'{key} {name}')
                self.assertLessEqual(b['x'] + b['width'], right + 1e-6, f'{key} {name}')
            for name in ('brand', 'footer', 'identity'):
                self.assertAlmostEqual(page['boxes'][name]['x'], layout.LEFT)
                self.assertAlmostEqual(page['boxes'][name]['width'], layout.WIDTH)


if __name__ == '__main__':
    unittest.main()
