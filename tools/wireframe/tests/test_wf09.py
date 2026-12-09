import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from test_wf02 import box, capture
from test_wf04 import fixture, material
from wf.articles import catalog
from wf.capture import normalize
from wf.layout import Box, fit_material_views
from wf.render import render

ROOT = Path(__file__).resolve().parents[1]


def extent(projection):
    (x0, y0), (x1, y1) = projection['paper_corners_mm']
    return min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)


class F2TwoViewsTests(unittest.TestCase):
    """F2: isometric and front view, one common scale, each centred in its half of the page."""

    def test_each_view_is_centred_in_its_band(self):
        area = Box(12, 20, 186, 260)
        bounds = {'iso': (0, 0, 100, 60), 'front': (0, 0, 100, 40)}
        caption, gap = 4, 4
        slots, scale = fit_material_views(area, bounds, caption, gap)
        band = (area.height - gap) / 2
        for index, key in enumerate(('iso', 'front')):
            top = area.top + index * (band + gap)
            view_height = band - caption
            slot = slots[key]
            self.assertAlmostEqual(slot.height, (bounds[key][3] - bounds[key][1]) * scale)
            self.assertAlmostEqual(slot.top - top, top + view_height - (slot.top + slot.height))
            self.assertLessEqual(slot.top + slot.height, top + view_height + 1e-9)

    def test_render_draws_both_views_at_one_scale_without_pages_reservation(self):
        source, geo = normalize(capture([box(0, 0, 0, 600, 720, 560), box(600, 0, 0, 600, 720, 560)]))
        settings = json.loads((ROOT / 'resources/typography.json').read_bytes())
        articles = catalog(fixture([material(code=str(i)) for i in range(8)]), None)
        with TemporaryDirectory() as tmp, patch('wf.materiality.texture_layer', lambda *a, **k: None):
            report = render(Path(tmp) / 'f2.pdf', source, geo, ['01', '02'], settings, ROOT,
                            articles=articles, f02=(geo, [], {'timings': {}}))
        views = report['02']['projections']
        self.assertEqual(set(views), {'iso', 'front'})
        self.assertAlmostEqual(views['iso']['scale_mm_per_mm'], views['front']['scale_mm_per_mm'])
        iso, front = extent(views['iso']), extent(views['front'])
        self.assertLess(iso[3], front[2])                      # isometric above, front below, no overlap
        fill = report['02']['boxes']['fill']
        for left, right, _, _ in (iso, front):                 # centred left-right in the page area
            self.assertAlmostEqual(left - fill['x'], fill['x'] + fill['width'] - right, delta=2.1)
        self.assertLess(report['02']['boxes']['identity']['top'], 40)


if __name__ == '__main__':
    unittest.main()
