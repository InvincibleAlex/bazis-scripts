import unittest

from test_wf04 import fixture, material
from wf.articles import catalog
from wf.editorial import plan


class HardwareGridTests(unittest.TestCase):
    """An incomplete last hardware row starts in the first column, not centred."""

    def test_last_row_is_left_aligned_in_the_same_columns(self):
        data = fixture([material(code=f'HA{i:03d}', section='hardware', kind='commercial', uid=f'h-{i}')
                        for i in range(23)])
        data['states'] = dict(materials='captured', edges='captured', hardware='captured')
        pages, _, _ = plan(catalog(data, None), 'Helvetica', 1, continuation_span_mm=240)
        rows = [cards for page in pages for _, cards in page.get('hardware', [])]
        self.assertGreater(len(rows), 1)
        full, last = rows[0], rows[-1]
        self.assertLess(len(last), len(full))
        self.assertEqual([card[2].x for card in last], [card[2].x for card in full[:len(last)]])
        self.assertEqual(sum(len(row) for row in rows), 23)


if __name__ == '__main__':
    unittest.main()
