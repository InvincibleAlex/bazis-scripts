import tempfile
import unittest
from pathlib import Path

from assembly_fonts import register_body_font
from export_dimensions import fmt
from tier_dimensions import GAP, Plan, tiers_from_tree

FRONT = ((1, 0, 0), (0, 1, 0))
TOP = ((1, 0, 0), (0, 0, -1))


def box(x0, y0, x1, y1, z0=0, z1=600):
    return (x0, y0, z0), (x1, y1, z1)


class TierDimensions(unittest.TestCase):
    """The dimensions shared by Export Cote ('Vederi') and Export Wireframe (F3)."""

    def setUp(self):
        register_body_font()
        # Kitchen: base modules on the floor, open shelves on them, wall units above.
        parents = {'m': None, 'b': 'm', 'i': 'm', 's': 'm',
                   'b1': 'b', 'b2': 'b', 'i1': 'i', 'i2': 'i', 's1': 's', 's2': 's',
                   'b1p': 'b1', 'b2p': 'b2', 's1p': 's1', 's2p': 's2'}
        names = {'b': 'Baza', 'i': 'Intermediar', 's': 'Suspendate'}
        boxes = {'b1p': box(0, 0, 1200, 900), 'b2p': box(1200, 0, 2900, 900),
                 'i1': box(0, 900, 18, 1600, 10, 160), 'i2': box(885, 900, 903, 1600, 10, 160),
                 's1p': box(0, 1600, 2000, 2200, 0, 320), 's2p': box(2000, 1600, 4300, 2200, 0, 320)}
        self.tiers = tiers_from_tree(parents, names, boxes)

    def test_tiers_and_modules_from_the_tree(self):
        self.assertEqual([name for name, _ in self.tiers], ['Baza', 'Intermediar', 'Suspendate'])
        self.assertTrue(all(measured for _, entries in self.tiers for _, measured in entries))

    def test_sides_middle_on_drawing_and_left_out_from_above(self):
        front = Plan(self.tiers, FRONT, (0, 0, 4300, 2200))
        self.assertEqual([line.label for line in front.sides['bottom']], ['Baza'])
        self.assertEqual([line.label for line in front.sides['top']], ['Suspendate'])
        self.assertEqual([line.label for line in front.inner], ['Intermediar'])
        above = Plan(self.tiers, TOP, (0, -600, 4300, 0))
        self.assertEqual(above.inner, [])

    def test_gap_is_one_total_and_modules_side_by_side_share_a_chain(self):
        front = Plan(self.tiers, FRONT, (0, 0, 4300, 2200))
        pieces = front.sides['bottom'][0].chain(0, 4300, .05 * 72 / 25.4, fmt)
        self.assertEqual([text for *_, text in pieces], ['1200', '1700', GAP.format('1400')])
        modules = [('Modul 1', [box(0, 0, 600, 900)]), ('Modul 2', [box(600, 0, 1200, 900)])]
        plan = Plan(modules, FRONT, (0, 0, 1200, 900))
        self.assertEqual(len(plan.sides['bottom']), 1)
        self.assertEqual(plan.inner, [])

    def test_modules_side_by_side_are_measured_whole_with_the_space_between(self):
        # Two stands, each built from loose boards (frame, inner graphic panel, legs), 160 apart.
        def stand(x):
            return [box(x, 0, x + 1000, 1750), box(x + 120, 400, x + 880, 1650), box(x + 220, 0, x + 300, 400)]
        tiers = [('Suport 1', stand(0)), ('Suport 2', stand(1160))]
        plan = Plan(tiers, FRONT, (0, 0, 2160, 1750))
        pieces = plan.sides['bottom'][0].chain(0, 2160, .05 * 72 / 25.4, fmt)
        self.assertEqual([text for *_, text in pieces], ['1000', '160', '1000'])

    def test_view_sheet_draws_the_shared_dimensions(self):
        from export_assembly import box_edges
        from model_views import write_model_views
        panels = []
        for index, (x0, x1) in enumerate(((0, 600), (600, 1200))):
            p = {'id': f'p{index}', 'bounds': {'min': [x0, 0, 0], 'max': [x1, 900, 500]}}
            p['edges'] = box_edges(p)
            panels.append(p)
        report = {'panels': panels, 'hardware': [], '_paic09_findings': []}
        with tempfile.TemporaryDirectory() as folder:
            write_model_views(report, Path(folder) / 'views.pdf', module_name='Test')
        front = next(f for f in report['_paic09_findings'] if f['view'] == 'Vedere din față')
        self.assertEqual([row['chain'] for row in front['dimensions']['bottom']], [['600', '600']])
        self.assertEqual(front['dimensions']['overall'], {'width': '1200', 'height': '900'})


if __name__ == '__main__':
    unittest.main()
