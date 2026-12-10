import json
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image
from pypdf import PdfReader
from render_wireframe import project_header
from test_wf02 import box, capture
from test_wf08 import big
from wf.capture import normalize
from wf.layout import brand_box, content_top, footer_box
from wf.render import render

ROOT = Path(__file__).resolve().parents[1]


def settings():
    data = json.loads((ROOT / 'resources/typography.json').read_bytes())
    data['f01']['type_profile'] = data['f01']['type_profiles']['A']
    data['f01']['layout'] = 'compact'
    return data


class BrandHeaderTests(unittest.TestCase):
    """Logo centred, project / order on the left, on every page, no Pages padding."""

    def test_header_text_from_bazis_order(self):
        day = datetime(2026, 11, 20)
        self.assertEqual(project_header({'order': {'name': 'Bucătărie Albinet', 'code': '118'}}, day),
                         'Proiect 118/20.11.2026')
        self.assertEqual(project_header({'order': {'name': 'Albinet', 'code': ''}}, day), 'Proiect Albinet/20.11.2026')
        self.assertEqual(project_header({}, day), 'Proiect 20.11.2026')

    def test_every_page_has_logo_centred_and_project_left(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        with TemporaryDirectory() as tmp:
            logo = Path(tmp) / 'logo.png'
            Image.new('RGBA', (400, 200), (0, 0, 0, 255)).save(logo)
            path = Path(tmp) / 'antet.pdf'
            report = render(path, source, geo, ['01', '03'], settings(), ROOT, articles=big(),
                            brand={'logo': logo, 'project': 'Proiect Test · Comanda 7 · 09.12.2026'})
            texts = [page.extract_text() for page in PdfReader(path).pages]
        self.assertEqual(len(texts), len(report))
        area = brand_box(settings()['pages'])
        for key, page in report.items():
            boxes = page['boxes']
            # Logo centred left-right on the sheet.
            self.assertAlmostEqual(boxes['logo']['x'] + boxes['logo']['width'] / 2, 105)
            self.assertAlmostEqual(boxes['logo']['height'], area.height)
            self.assertAlmostEqual(boxes['logo']['width'], area.height * 2)
            self.assertEqual(boxes['identity']['top'], content_top(settings()['pages']))
        for text in texts:
            self.assertIn('Proiect Test · Comanda 7 · 09.12.2026', text)
        # The large Pages reservation is gone: F1 starts right under the header.
        self.assertLess(report['01']['boxes']['identity']['top'], 25)

    def test_footer_on_every_page_with_links_and_no_page_number(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        footer = {'left': ['Strada Test, nr. 1', '700000 Oras'],
                  'right': [{'text': 'contact@exemplu.ro', 'url': 'mailto:contact@exemplu.ro'},
                            {'text': 'www.exemplu.ro', 'url': 'https://www.exemplu.ro', 'underline': True}]}
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'subsol.pdf'
            report = render(path, source, geo, ['01', '03'], settings(), ROOT, articles=big(),
                            brand={'project': 'Proiect 7/09.12.2026', 'footer': footer})
            reader = PdfReader(path)
            pages = list(reader.pages)
            links = [[a.get_object()['/A']['/URI'] for a in page.get('/Annots', [])] for page in pages]
            texts = [page.extract_text() for page in pages]
        self.assertGreater(len(pages), 2)
        for page_links, text in zip(links, texts):
            self.assertEqual(sorted(page_links), ['https://www.exemplu.ro', 'mailto:contact@exemplu.ro'])
            for line in ('Strada Test, nr. 1', '700000 Oras', 'contact@exemplu.ro', 'www.exemplu.ro'):
                self.assertIn(line, text)
            # No page counter in the footer.
            self.assertNotRegex(text.split('www.exemplu.ro')[-1], r'\d+\s*[-/]\s*\d+')
        footer_area = footer_box(settings()['pages'])
        # Footer ends 5 mm above the sheet edge; content stops 5 mm above the footer.
        self.assertAlmostEqual(footer_area.top + footer_area.height, 297 - 5)
        bottom = footer_area.top - 5
        for page in report.values():
            self.assertIn('footer', page['boxes'])
            content = [b for k, b in {**page['boxes'], **page.get('item_boxes', {})}.items()
                       if k not in ('footer', 'brand', 'logo')]
            self.assertLessEqual(max(b['top'] + b['height'] for b in content), bottom + 1e-6)

    def test_missing_logo_keeps_project_text(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'fara-logo.pdf'
            report = render(path, source, geo, ['03'], settings(), ROOT,
                            brand={'project': 'Proiect Fara Logo'})
            text = PdfReader(path).pages[0].extract_text()
        self.assertNotIn('logo', report['03']['boxes'])
        self.assertIn('Proiect Fara Logo', text)

    def test_address_lines_can_link_to_the_map(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        place = 'https://maps.example/loc'
        footer = {'left': [{'text': 'Strada Test, nr. 1', 'url': place}, {'text': '700000 Oras', 'url': place}],
                  'right': [{'text': 'www.exemplu.ro', 'url': 'https://www.exemplu.ro'}]}
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'harta.pdf'
            render(path, source, geo, ['03'], settings(), ROOT, brand={'project': 'Proiect 1', 'footer': footer})
            page = PdfReader(path).pages[0]
            links = [a.get_object() for a in page.get('/Annots', [])]
            text = page.extract_text()
        uris = [a['/A']['/URI'] for a in links]
        self.assertEqual(uris.count(place), 2)
        left_link = next(a for a in links if a['/A']['/URI'] == place)
        self.assertLess(float(left_link['/Rect'][0]), 100)  # on the left half of the sheet
        self.assertIn('Strada Test, nr. 1', text)


if __name__ == '__main__':
    unittest.main()
