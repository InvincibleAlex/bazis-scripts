import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from pypdf import PdfReader
from test_wf02 import box, capture
from test_wf08 import big
from test_wf13 import ROOT, settings
from wf import layout
from wf.capture import normalize
from wf.layout import brand_box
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

    def test_titles_and_captions_share_one_size_on_every_page(self):
        config = settings()
        size = config['titles']['caption_pt']
        self.assertEqual({config['brand']['header_pt'], config['titles']['model_pt'], config['titles']['sheet_pt'],
                          config['titles']['section_pt']}, {size})
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'titluri.pdf'
            render(path, source, geo, ['01', '03'], config, ROOT, articles=big(),
                   brand={'project': 'Proiect 1/10.12.2026'})
            found = {}
            for number, page in enumerate(PdfReader(path).pages):
                def visit(text, cm, tm, font, font_size, number=number):
                    text = text.strip()
                    if text.startswith(('Proiect', 'Ansamblu Mobilier', 'Vedere', 'MATERIALE', 'CANTURI', 'FERONERIE',
                                        source['label'])):
                        found.setdefault(text, set()).add(round(font_size * tm[0], 2))
                page.extract_text(visitor_text=visit)
        self.assertTrue(any(k.startswith('Vedere din') for k in found))
        self.assertTrue(any(k.startswith('Ansamblu Mobilier') for k in found))
        self.assertTrue(any(k.startswith('MATERIALE') for k in found))
        for text, sizes in found.items():
            self.assertEqual(sizes, {size}, text)

    def test_top_margin_is_five_mm(self):
        self.assertEqual(brand_box(settings()['pages']).top, 5)

    def test_identity_text_is_centred_between_the_lines(self):
        from reportlab.pdfbase import pdfmetrics
        config = settings()
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'identitate.pdf'
            report = render(path, source, geo, ['03'], config, ROOT)
            baselines = []
            def visit(text, cm, tm, font, font_size):
                if text.strip().startswith('Ansamblu Mobilier'):
                    baselines.append((297 * 72 / 25.4 - tm[5]) * 25.4 / 72)
            PdfReader(path).pages[0].extract_text(visitor_text=visit)
        names = [n for n in ('Body', 'Helvetica') if n in pdfmetrics.getRegisteredFontNames()] or ['Helvetica']
        face = pdfmetrics.getFont(names[0]).face
        cap = (getattr(face, 'capHeight', 700) or 700) / 1000 * config['titles']['sheet_pt'] * 25.4 / 72
        identity, front = report['03']['boxes']['identity'], report['03']['boxes']['front']
        above = baselines[0] - cap - identity['top']
        below = front['top'] - baselines[0]
        self.assertAlmostEqual(above, below, delta=.3)


if __name__ == '__main__':
    unittest.main()
