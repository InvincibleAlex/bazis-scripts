import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from pypdf import PdfReader
from test_wf02 import box,capture
from test_wf04 import fixture,material
from wf.articles import catalog
from wf.capture import normalize
from wf.editorial import plan,section_height
from wf.render import render

ROOT=Path(__file__).resolve().parents[1]


class TypeCalibrationTests(unittest.TestCase):
    def test_sizes_measured_and_emitted_without_auto_scaling(self):
        source,geo=normalize(capture([box(0,0,0,500,800,400)]))
        for key,expected in (('A',(6,5.5)),('B',(5,5))):
            with TemporaryDirectory() as tmp:
                path=Path(tmp)/'calibration.pdf'
                settings=json.loads((ROOT/'resources/typography.json').read_bytes())
                f=settings['f01']
                f['type_profile']=f['type_profiles'][key]
                render(path,source,geo,['01'],settings,ROOT,
                       articles=catalog(fixture([material(name='Sample item',code='CODE42')]),None))
                sizes={}
                reader=PdfReader(path)
                self.assertEqual(len(reader.pages),1)
                reader.pages[0].extract_text(visitor_text=lambda text,u,t,font,pt:sizes.update({text.strip():pt}))
                self.assertEqual(sizes['Sample item'],expected[0])
                self.assertEqual(sizes['CODE42'],expected[1])
                self.assertEqual(sizes['MATERIALE'],settings['titles']['section_pt'])

    def test_occupied_samples_are_measured_and_preserve_articles(self):
        data=catalog(fixture([material(code=str(i)) for i in range(12)]),None)
        profile={'name':6,'code':5.5,'attr':5.5,'missing':5.5,'native':5.5}
        args=dict(mode='compact',min_font=5.5,typography=profile)
        basic,_,_=plan(data,'Helvetica',1,**args)
        full,_,_=plan(data,'Helvetica',1,full_visuals=True,**args)
        self.assertGreater(section_height(full[0],'compact'),section_height(basic[0],'compact'))
        self.assertEqual(sum(len(cards) for _,cards in full[0]['materials']),12)
        self.assertTrue(all(h==9 for _,cards in full[0]['materials'] for *_,h in cards))
