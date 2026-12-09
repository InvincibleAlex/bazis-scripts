import unittest
from io import BytesIO
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.units import mm

from wf.capture import Geometry
from wf.dimensioning import annotate, declared_references, dimension_groups, extrema, intersects, structural_references
from wf.layout import Box


class DimensioningTests(unittest.TestCase):
    def test_explicit_module_across_wrappers_does_not_depend_on_name(self):
        geometry = Geometry()
        geometry.inventory = [
            dict(id='root', parent=None, role='assembly'),
            dict(id='wrapper', parent='root', role='assembly'),
            dict(id='a', uid='7', parent='wrapper', role='assembly',
                 assembly_unit=True, name='Étage'),
            dict(id='b', uid='8', parent='a', role='assembly', assembly_unit=True),
            dict(id='edge', parent='b', role='panel'),
            dict(id='loose', parent='wrapper', role='panel'),
        ]
        geometry.uids = {'edge':'20', 'loose':'21'}
        geometry.edge_indexes = {'edge':[[3,4,5]]}
        geometry.extend([('edge','panel',-1,[((18,31,42),(18,31,2))]),
                         ('loose','panel',1,[((18,31,42),(18,31,2))])])
        groups, unassigned = dimension_groups(geometry)
        self.assertEqual(set(groups), {'7','8'})
        self.assertEqual(groups['8']['parent'], '7')
        self.assertIsNone(groups['7']['parent'])
        self.assertEqual(unassigned, ['21'])
        low, high = extrema(groups['7']['members'], (0,0,-1))
        self.assertEqual(high['value']-low['value'], 40)
        self.assertEqual((low['uid'],low['edge'],low['end']), ('20',[3,4,5],0))
        self.assertEqual(extrema(groups['8']['members'], (1,0,0), (0,0,-1))[0]['end'],1)

    def test_oblique_segment_crossing_text_or_line(self):
        self.assertTrue(intersects(((0,0),(10,10)), (4,5,6,7)))
        self.assertFalse(intersects(((0,0),(10,10)), (4,6,5,7)))

    def test_adjacent_modules_share_lane_and_general_dimension_is_outside(self):
        geometry = Geometry()
        groups = {}
        projected = {}
        for key,x in [('a',0),('b',40)]:
            points = [(x,0,0),(x+40,0,0),(x+40,30,0),(x,30,0)]
            edges = list(zip(points,points[1:]+points[:1]))
            refs = list(range(4))
            geometry.append((key,'panel',1,edges))
            geometry.uids[key] = key
            geometry.edge_indexes[key] = refs
            groups[key] = dict(uid=key,parent=None,name=key,designation=None,members=[(key,edges,refs)])
            projected.update({(p[:2],q[:2]): True for p,q in edges})
        ledger = annotate(Canvas(BytesIO()),geometry,(groups,[]),((1,0,0),(0,1,0)),
                          projected,lambda p:(20+p[0],55-p[1]),Box(0,1,120,80),
                          'Helvetica',1,lambda y:(100-y)*mm)
        dims = [d for d in ledger['dimensions'] if d['axis']==0]
        self.assertEqual([(d['scope'],d['value_mm']) for d in dims],
                         [('assembly',80),('a',40),('b',40)])
        self.assertEqual(dims[1]['lane_mm'],dims[2]['lane_mm'])
        self.assertLess(dims[0]['lane_mm'],25)

    def test_only_supported_boards_define_shelf_spacing(self):
        geometry = Geometry()
        parts=[]
        for uid,role,lo,hi in [
            ('a','panel',(20,100,30),(180,118,110)),
            ('b','panel',(20,210,30),(180,228,110)),
            ('c','panel',(420,220,30),(580,238,110)),
            ('left','profile',(18,40,35),(24,260,44)),
            ('right','profile',(176,40,35),(182,260,44)),
        ]:
            edges=[(lo,hi)]
            parts.append((uid,edges,[0]))
            geometry.append((uid,role,1,edges))
            geometry.uids[uid]=uid
        found=list(structural_references(geometry,parts,((1,0,0),(0,1,0))))
        gaps=[pair for role,_,pair in found if role=='clear_shelf_spacing']
        self.assertEqual(len(gaps),1)
        self.assertEqual(gaps[0][1]['value']-gaps[0][0]['value'],92)
        self.assertTrue(all(p['uid']!='c' for _,_,pair in found for p in pair))

    def test_cumulative_requires_declared_origin_and_uses_native_endpoints(self):
        geometry=Geometry()
        geometry.append(('a','panel',-1,[((20,100,30),(180,100,110))]))
        geometry.uids['a']='17'
        geometry.edge_indexes['a']=[7]
        basis=((1,0,0),(0,1,0))
        self.assertEqual(list(declared_references(geometry,basis)),[])
        row=dict(level='cumulative',axis=0,purpose='Reper fixare',
                 start=dict(uid='17',edge=7,end=0),target=dict(uid='17',edge=7,end=1))
        geometry.f03_references=[row]
        with self.assertRaisesRegex(ValueError,'Origine'):
            list(declared_references(geometry,basis))
        row['origin']='Reper A'
        [(record,index,(start,target))]=declared_references(geometry,basis)
        self.assertEqual((record['origin'],index,target['value']-start['value']),('Reper A',0,160))
