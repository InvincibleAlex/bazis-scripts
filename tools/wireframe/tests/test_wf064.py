import unittest

from wf.capture import Geometry
from wf.f03 import common_scale, plan


class ExteriorRailTests(unittest.TestCase):
    def test_conventional_scale_only_when_near_feasible(self):
        self.assertEqual(common_scale(1/24), 1/25)
        self.assertAlmostEqual(common_scale(1/33.1), 1/33.1)
        self.assertLessEqual(common_scale(1/24.8888), 1/24.8888)

    def test_equal_lengths_in_distinct_intervals_share_modular_rail(self):
        geometry=Geometry()
        groups={}
        for uid,x in [('a',0),('b',150)]:
            edges=[((x,0,0),(x+100,100,0))]
            geometry.append((uid,'panel',1,edges))
            geometry.uids[uid]=uid
            geometry.edge_indexes[uid]=[0]
            groups[uid]=dict(parent=None,members=[(uid,edges,[0])])
        result=plan(geometry,(groups,[]),((1,0,0),(0,1,0)),'front')
        rails=result['rails'][0]
        self.assertEqual([r['scope'] for r in rails[0]],['a','separation:a:b','b'])
        self.assertEqual(rails[-1][0]['level'],'overall')
        self.assertEqual(rails[-1][0]['value_mm'],250)
