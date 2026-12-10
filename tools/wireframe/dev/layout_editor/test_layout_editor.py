import json
import re
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[1]), str(HERE.parents[1] / 'tests')]

from test_wf02 import box, capture
from test_wf08 import big
from test_wf13 import ROOT, settings
from wf.capture import normalize
from wf.layout import brand_box
from layout_editor import build, page_label
from make_layout_editor import layout_of, recording
from wf.render import render


def editor_data(html):
    return json.loads(re.search(r'const DATA=(.*?);\n\(function', html, re.S).group(1))


class LayoutEditorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        folder = Path(self.tmp.name)
        logo = folder / 'logo.png'
        Image.new('RGBA', (400, 200), (0, 0, 0, 255)).save(logo)
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400), box(500, 0, 0, 500, 800, 400)]))
        with recording() as canvases:
            self.report = render(folder / 'editor.pdf', source, geo, ['01', '03'], settings(), ROOT, articles=big(),
                                 brand={'logo': logo, 'project': 'Proiect 7/10.12.2026',
                                        'footer': {'left': ['Strada Test'], 'right': [{'text': 'www.exemplu.ro'}]}})
        self.layout = layout_of(canvases[-1], self.report)
        self.source = source

    def test_records_one_page_per_pdf_page_in_sheet_mm(self):
        self.assertEqual(len(self.layout['pages']), len(self.report))
        area = brand_box(settings()['pages'])
        for page, (key, report) in zip(self.layout['pages'], self.report.items()):
            project = [e for e in page if e['t'] == 'text' and e['txt'] == 'Proiect 7/10.12.2026']
            self.assertEqual(len(project), 1, key)
            text = project[0]
            self.assertAlmostEqual(text['x'], area.x, places=2)
            self.assertTrue(area.top <= text['y'] <= area.top + area.height)
            self.assertEqual(text['align'], 'left')
            image = [e for e in page if e['t'] == 'image']
            logo = report['boxes']['logo']
            self.assertAlmostEqual(image[0]['x'], logo['x'], places=1)
            self.assertAlmostEqual(image[0]['w'], logo['width'], places=1)
            right = [e for e in page if e['t'] == 'text' and e['txt'] == 'www.exemplu.ro'][0]
            self.assertEqual(right['align'], 'right')
            self.assertAlmostEqual(right['bbox'][2], report['boxes']['footer']['x'] + report['boxes']['footer']['width'], 1)

    def test_f3_dimensions_are_grouped_and_vertical_labels_rotated(self):
        f3 = self.layout['pages'][list(self.report).index('03')]
        groups = {e['g'] for e in f3 if e.get('g')}
        self.assertTrue({'front.cote', 'top.cote'} <= groups)
        self.assertTrue(any(e['t'] == 'text' and e.get('rot') and e.get('g') for e in f3))
        # The view drawing itself is not part of the dimensions.
        self.assertTrue(any(e['t'] == 'path' and not e.get('g') and e['bbox'][2] - e['bbox'][0] > 50 for e in f3))

    def test_html_is_self_contained_with_pages_and_settings(self):
        html = build(self.layout, settings(), self.source, 'Model - Cadru F01+F03.pdf')
        data = editor_data(html)
        self.assertEqual([p['label'] for p in data['pages']], [page_label(k) for k in self.report])
        self.assertEqual(data['pages'][0]['label'], 'F1')
        self.assertIn('materials', data['pages'][0]['sections'])
        self.assertIn('front.cote', data['pages'][-1]['groups'])
        self.assertTrue(data['images'][0].startswith('data:image/png;base64,'))
        self.assertNotIn('type_profile', data['settings']['f01'])
        self.assertEqual(data['settings']['pages']['footer_bottom_mm'], 5)
        self.assertNotIn('</script', html.split('const DATA=')[1].split('\n(function')[0])
        self.assertNotIn('/*__DATA__*/', html)

    def test_renderer_is_restored_after_recording(self):
        import wf.render
        from reportlab.pdfgen.canvas import Canvas
        self.assertIs(wf.render.Canvas, Canvas)



if __name__ == '__main__':
    unittest.main()
