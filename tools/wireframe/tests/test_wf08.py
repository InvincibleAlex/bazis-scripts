import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from pypdf import PdfReader
from test_wf02 import box, capture
from test_wf04 import fixture, material
from wf.articles import catalog
from wf.capture import normalize
from wf.editorial import LAYOUTS, CapacityError, plan, section_height
from wf.render import render

ROOT = Path(__file__).resolve().parents[1]


def big(count=65):
    data = fixture([material(code=f'{section[:2].upper()}{i:03d}', section=section, kind=role, uid=f'{section}-{i}')
                    for section, role in [('materials', 'substrate'), ('edges', 'edge'), ('hardware', 'commercial')]
                    for i in range(count)])
    data['states'] = dict(materials='captured', edges='captured', hardware='captured')
    return catalog(data, None)


def codes(page):
    return [card[0]['code'] for rows in page.values() for _, cards in rows for card in cards]


class F1ContinuationTests(unittest.TestCase):
    """F1 gets extra pages only when its lists do not fit."""

    def test_fits_on_one_page_without_extra_pages(self):
        data = catalog(fixture([material(code=str(i)) for i in range(12)]), None)
        pages, _, _ = plan(data, 'Helvetica', 1, continuation_span_mm=240)
        self.assertEqual(len(pages), 1)
        self.assertEqual(pages[0].continued, set())

    def test_overflow_without_continuation_still_refuses(self):
        with self.assertRaisesRegex(CapacityError, 'materials=65, edges=65, hardware=65'):
            plan(big(), 'Helvetica', 1)

    def test_overflow_splits_whole_rows_and_keeps_every_card_once(self):
        data = big()
        first, following = 220 - 85, 240
        pages, _, _ = plan(data, 'Helvetica', 1, continuation_span_mm=following)
        self.assertGreater(len(pages), 1)
        self.assertLessEqual(section_height(pages[0]), first)
        for page in pages[1:]:
            self.assertLessEqual(section_height(page), following)
        printed = [code for page in pages for code in codes(page)]
        expected = [row['code'] for key in ('materials', 'edges', 'hardware') for row in data['sections'][key]]
        self.assertEqual(sorted(printed), sorted(expected))
        self.assertEqual(len(printed), len(set(printed)))
        # Section order is kept and a section that moves on is marked as continued.
        order = [key for page in pages for key in page]
        self.assertEqual([k for i, k in enumerate(order) if i == 0 or order[i - 1] != k],
                         ['materials', 'edges', 'hardware'])
        for page in pages[1:]:
            first_key = next(iter(page))
            starts_here = all(codes({first_key: page[first_key]})[0] != row['code']
                              for row in data['sections'][first_key][:1])
            self.assertEqual(first_key in page.continued, starts_here)

    def test_render_puts_extra_pages_before_f3(self):
        source, geo = normalize(capture([box(0, 0, 0, 500, 800, 400)]))
        settings = json.loads((ROOT / 'resources/typography.json').read_bytes())
        settings['f01']['type_profile'] = settings['f01']['type_profiles']['A']
        settings['f01']['layout'] = 'compact'
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'continuare.pdf'
            report = render(path, source, geo, ['01', '03'], settings, ROOT, articles=big())
            reader = PdfReader(path)
            extra = [key for key in report if key.startswith('01.')]
            self.assertTrue(extra)
            self.assertEqual(len(reader.pages), len(report))
            self.assertEqual(list(report), ['01', *extra, '03'])
            texts = [page.extract_text() for page in reader.pages]
            total = 1 + len(extra)
            # No page counter on any page (only the '(continuare)' mark).
            for page_text in texts[:total]:
                self.assertNotIn(f'/{total}', page_text)
            self.assertIn('(continuare)', texts[1])
            self.assertNotIn('(continuare)', texts[0])
            printed = re.findall(r'\b(?:MA|ED|HA)\d{3}\b', '\n'.join(texts[:total]))
            self.assertEqual(len(printed), 3 * 65)
            self.assertEqual(len(set(printed)), 3 * 65)


if __name__ == '__main__':
    unittest.main()
