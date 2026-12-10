import unittest

from reportlab.lib.units import mm

from wf import cote_views
from wf.cote_tiers import GAP, Line, Plan

FRONT = ((1, 0, 0), (0, 1, 0))


def box(x0, y0, x1, y1, z0=0, z1=600):
    return (x0, y0, z0), (x1, y1, z1)


class TierChainTests(unittest.TestCase):
    """F3 test mode: one chain per tier, gaps merged, chains placed on the side they belong to."""

    def setUp(self):
        self.fmt = cote_views.cote()['fmt']
        # A kitchen like the sample: base 0..2900 (h 0..900), shelves on it, wall units across 0..4300.
        self.tiers = [
            ('Baza', [box(0, 0, 600, 900), box(600, 0, 1800, 900), box(1800, 0, 2900, 900)]),
            ('Intermediar', [box(0, 900, 18, 1600), box(885, 900, 903, 1600), box(2882, 900, 2900, 1600),
                             box(18, 1250, 885, 1268)]),
            ('Suspendate', [box(0, 1600, 1200, 2200, 0, 320), box(1200, 1600, 3100, 2200, 0, 320),
                            box(3100, 1600, 4300, 2200, 0, 320)]),
        ]

    def test_gap_is_one_dimension_with_its_total(self):
        line = Line('Baza', [(0, 600, 900), (600, 1800, 900), (1800, 2900, 900)])
        pieces = line.chain(0, 4300, .05 * mm, self.fmt)
        self.assertEqual([text for *_, text in pieces], ['600', '1200', '1100', GAP.format('1400')])

    def test_tiers_go_to_their_side_middle_on_the_drawing(self):
        plan = Plan(self.tiers, FRONT, (0, 0, 4300, 2200))
        self.assertEqual([line.label for line in plan.sides['bottom']], ['Baza'])
        self.assertEqual([line.label for line in plan.inner], ['Intermediar'])
        self.assertEqual([line.label for line in plan.sides['top']], ['Suspendate'])
        right = plan.sides['right'][0].chain(0, 2200, .05 * mm, self.fmt)
        self.assertEqual([text for *_, text in right], [GAP.format('1600'), '600'])

    def test_chain_equal_to_overall_or_to_another_is_drawn_once(self):
        tiers = [('Baza', [box(0, 0, 600, 900)]), ('Intermediar', [box(0, 900, 600, 1600)]),
                 ('Suspendate', [box(0, 1600, 600, 2200)])]
        plan = Plan(tiers, FRONT, (0, 0, 600, 2200))
        plan.settle(.05 * mm, self.fmt)
        self.assertEqual(plan.sides['bottom'], [])
        self.assertEqual(plan.sides['top'], [])
        self.assertEqual(len(plan.sides['left']), 1)
        self.assertEqual(plan.sides['right'], [])

    def test_reserve_grows_with_the_rails(self):
        plan = Plan(self.tiers, FRONT, (0, 0, 4300, 2200))
        left, top, right, bottom = plan.reserve()
        self.assertGreater(bottom, top)
        self.assertGreater(top, 3)
        # The top chain keeps clear of the line above the view.
        from wf.cote_tiers import TOP_PADDING
        self.assertGreaterEqual(top, TOP_PADDING + 6)

    def test_loose_panel_next_to_modules_does_not_cut_the_chain(self):
        # Two wall modules and one long loose panel across both (as a covering strip).
        tiers = [('Suspendate', [(box(0, 1600, 1200, 2200), True), (box(1200, 1600, 2400, 2200), True),
                                 (box(0, 1600, 1700, 1618), False)])]
        plan = Plan(tiers, FRONT, (0, 0, 2400, 2200))
        pieces = plan.sides['top'][0].chain(0, 2400, .05 * mm, self.fmt)
        self.assertEqual([text for *_, text in pieces], ['1200', '1200'])

    def test_same_gap_on_stacked_chains_stays_only_outermost(self):
        from wf.cote_tiers import shared_gaps_outermost
        inner = [(0, 2900, False, '2900'), (2900, 4300, True, '1400')]
        outer = [(0, 1000, False, '1000'), (1000, 2900, False, '1900'), (2900, 4300, True, '1400')]
        kept = shared_gaps_outermost([inner, outer])
        self.assertEqual([p[3] for p in kept[0]], ['2900'])
        self.assertEqual([p[3] for p in kept[1]], ['1000', '1900', '1400'])

    def test_middle_tier_is_left_out_of_the_view_from_above(self):
        # Seen from above (depth upwards): shelves and wall units both reach the back.
        top_view = ((1, 0, 0), (0, 0, -1))
        tiers = [('Baza', [box(0, 0, 2900, 900, 0, 600)]),
                 ('Intermediar', [box(0, 900, 1000, 1600, 10, 160), box(1000, 900, 2900, 1600, 10, 160)]),
                 ('Suspendate', [box(0, 1600, 2000, 2200, 0, 320), box(2000, 1600, 4300, 2200, 0, 320)])]
        plan = Plan(tiers, top_view, (0, -600, 4300, 0))
        self.assertEqual([line.label for line in plan.sides['top']], ['Suspendate'])
        self.assertEqual(plan.inner, [])


if __name__ == '__main__':
    unittest.main()
