import unittest

from reportlab.lib.units import mm
from wf.capture import Geometry
from wf.f03 import TEXT_PAD, arrange, plan
from wf.layout import Box, placement

PAGE_H = 297


def py(top):
    return (PAGE_H - top) * mm


def layout(names, gap=10):
    """Cabinets side by side, 10 mm apart, each named; returns placed dimensions and labels."""
    g = Geometry()
    groups = {}
    x = 0
    for uid, (name, width) in names.items():
        edges = [((x, 0, 0), (x + width, 600, 0))]
        g.append((uid, 'panel', 1, edges))
        g.uids[uid] = uid
        g.edge_indexes[uid] = [0]
        groups[uid] = dict(parent=None, name=name, members=[(uid, edges, [0])])
        x += width + gap
    basis = ((1, 0, 0), (0, 1, 0))
    result = plan(g, (groups, []), basis, 'front')
    box = Box(10, 20, 190, 250)
    bounds = (0, 0, x - gap, 600)
    scale = 150 / (x - gap)
    dims, labels, _, unplaced, _ = arrange(result, basis, placement(Box(30, 120, 150, 90), bounds, scale),
                                         box, 'Helvetica', py, 'Helvetica')
    return dims, labels, unplaced


def top_mm(box):        # upper edge of a text box, page mm from top
    return PAGE_H - box[3] / mm


def bottom_mm(box):     # lower edge of a text box, page mm from top
    return PAGE_H - box[1] / mm


def overlap(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


class F3NamedDimensionTests(unittest.TestCase):
    """Named widths on F3: name above the line, value below, same padding, no collisions."""

    def test_name_above_value_below_with_equal_padding(self):
        dims, labels, unplaced = layout({'a': ('Modul 1', 600), 'b': ('Modul 2', 1200)})
        self.assertFalse(unplaced)
        by_line = {}
        for tag in labels:
            by_line.setdefault(tag['lane_mm'], []).append(tag)
        named = [d for d in dims if d.get('label')]
        self.assertEqual(len(named), 2)
        for dim in named:
            line = dim['lane_mm']
            tag = next(t for t in by_line[line] if t['label'] == dim['label'])
            gap_name = line - bottom_mm(tag['text_box'])
            gap_value = top_mm(dim['text_box']) - line
            self.assertAlmostEqual(gap_name, TEXT_PAD, places=6)
            self.assertAlmostEqual(gap_value, TEXT_PAD, places=6)

    def test_short_names_use_one_row_long_names_get_a_second_row(self):
        _, labels, _ = layout({'a': ('A', 600), 'b': ('B', 600)})
        self.assertEqual(len({round(bottom_mm(t['text_box']), 4) for t in labels}), 1)
        long = ('Modul suspendat cu un nume foarte lung pentru proba de suprapunere ' * 2)[:78]
        _, labels, unplaced = layout({'a': (long + ' A', 500), 'b': (long + ' B', 500)}, gap=60)
        self.assertFalse(unplaced)
        self.assertEqual(len({round(bottom_mm(t['text_box']), 4) for t in labels}), 2)

    def test_no_text_boxes_overlap(self):
        dims, labels, _ = layout({'a': ('Modul Suspendat 1', 614), 'b': ('Modul Suspendat 2', 1228),
                                  'c': ('Modul Suspendat 3', 1228), 'd': ('Modul Suspendat 4', 1213)})
        boxes = [d['text_box'] for d in dims] + [t['text_box'] for t in labels]
        for i, a in enumerate(boxes):
            for b in boxes[i + 1:]:
                self.assertFalse(overlap(a, b))


if __name__ == '__main__':
    unittest.main()
