"""Build-independent checks for WF-02 projections and layout."""
import json
import math
from pathlib import Path
import tempfile
import unittest

from pypdf import PdfReader
from wf.capture import normalize,SCHEMA,frame_info
from wf.layout import Box,Zone,fit,stack,placement,sheet_boxes,content_top
from wf.projection import project,views
from wf.render import render


def box(x,y,z,w,h,d):
    points=[[x+(i&1)*w,y+((i>>1)&1)*h,z+((i>>2)&1)*d] for i in range(8)]
    return [[p,points[i|(1<<bit)]] for i,p in enumerate(points) for bit in range(3) if not i&(1<<bit)]


def capture(geometry):
    return dict(schema=SCHEMA,units='mm',edge_space='global',
        source=dict(identity='synthetic',label='Fixture',configuration='montaj',mode='test',
                    scope='whole_model',build='synthetic',sha256='0'*64),
        objects=[dict(id='root',parent=None,role='assembly',visible=True),
            *[dict(id=f'id-{i}',uid=str(i),parent='root',role='panel',visible=True,
                   edge_status='native',edges=edges) for i,edges in enumerate(geometry,1)]])


class ContractTests(unittest.TestCase):
    def test_duplicate_uid_and_parent(self):
        for change in (dict(uid='1'),dict(parent='id-2')):
            data=capture([box(0,0,0,3,4,5),box(7,8,9,3,4,5)])
            data['objects'][-1].update(change)
            with self.assertRaises(ValueError):normalize(data)

    def test_missing_edges_and_nonfinite_fail(self):
        for invalid in ([],[[[1,2,math.inf],[1,2,3]]]):
            data=capture([invalid])
            with self.assertRaises(ValueError):normalize(data)

    def test_wrong_unit_and_bad_provenance_fail(self):
        data=capture([box(0,0,0,10,10,10)])
        data['units']='inch'
        with self.assertRaises(ValueError):normalize(data)
        data['units']='mm';data['source']['sha256']='?'
        with self.assertRaises(ValueError):normalize(data)

    def test_mirrored_frame_preserves_determinant_and_global_points(self):
        frame=dict(origin=[100,20,1],axes=[[-1,0,0],[0,1,0],[0,0,1]])
        self.assertEqual(frame_info(frame)[2],-1)
        data=capture([box(10,0,0,20,30,40)])
        data['objects'][-1]['frame']=frame
        _,objects=normalize(data)
        self.assertEqual(project(objects,views()['front'])[0],(10,0,30,30))


class LayoutTests(unittest.TestCase):
    def test_measured_height_aligns_and_hidden_redistributes(self):
        area=Box(10,42,190,100)
        a=stack(area,[Zone('view',20,15,100,1),Zone('list',20,12,30)],2)
        b=stack(area,[Zone('view',20,15,100,1),Zone('list',20,12,30,visible=False)],2)
        self.assertEqual((a['view'].height,a['list'].top),(78,122))
        self.assertEqual(b['view'].height,100)
        with self.assertRaises(ValueError):stack(area,[Zone('x',110,10,150)],2)

    def test_pages_reservation_and_no_extra_page_footer(self):
        for sheet in ('01','02','03'):
            boxes=sheet_boxes(sheet,lambda label,size:4)
            # Every sheet starts right under the brand header (logo + project), no Pages reservation.
            minimum=content_top()
            for box_ in boxes.values():
                self.assertGreaterEqual(box_.top,minimum)
                self.assertLessEqual(box_.top+box_.height,287+1e-8)

    def test_projection_scales_linear_tall_compact_asymmetric(self):
        fixtures={'linear':[box(0,0,0,3000,600,500)],'tall':[box(0,0,0,400,2800,450)],
                  'compact':[box(0,0,0,600,700,600)],
                  'asym':[box(0,0,0,900,900,800),box(500,900,550,400,900,250)]}
        ortho={k:v for k,v in views().items() if k!='iso'}
        for name,fixture in fixtures.items():
            with self.subTest(name=name):
                _,objects=normalize(capture(fixture))
                geometry={k:project(objects,v) for k,v in ortho.items()}
                bounds={k:b for k,(b,_) in geometry.items()}
                boxes={k:Box(0,0,100,60) for k in ortho}
                scale=fit(boxes,bounds)
                for k,bound in bounds.items():
                    a,b=placement(boxes[k],bound,scale)((bound[0],bound[3]))
                    c,d=placement(boxes[k],bound,scale)((bound[2],bound[1]))
                    self.assertAlmostEqual(c-a,(bound[2]-bound[0])*scale)
                    self.assertAlmostEqual(d-b,(bound[3]-bound[1])*scale)
                    self.assertGreaterEqual(min(a,b),-1e-8)
                    self.assertLessEqual(c,100+1e-8);self.assertLessEqual(d,60+1e-8)
                if name=='asym':
                    self.assertNotEqual(geometry['left'][1],geometry['right'][1])
                    self.assertNotEqual(ortho['left'],ortho['right'])

    def test_vector_pdf_debug_and_standard_are_separate(self):
        source,objs=normalize(capture([box(0,0,0,600,800,500)]))
        with tempfile.TemporaryDirectory() as d:
            for enabled in (False,True):
                path=Path(d)/f'{enabled}.pdf'
                settings={'prototype':{}}
                report=render(path,source,objs,['01','02','03'],settings,Path(d),enabled)
                pages=PdfReader(path).pages
                self.assertEqual(len(pages),3)
                self.assertEqual(set(report['03']['projections']),{'front','top','left','right'})
                self.assertEqual(len({v['scale_mm_per_mm'] for v in report['03']['projections'].values()}),1)
                self.assertEqual(report['02']['projections'],{})
                for page in pages:
                    self.assertAlmostEqual(float(page.mediabox.width)*25.4/72,210,places=3)
                    ops=[op for _,op in page.get_contents().operations]
                    self.assertNotIn(b'Do',ops)
                    self.assertEqual(b're' in ops,enabled)


if __name__=='__main__':
    unittest.main()
