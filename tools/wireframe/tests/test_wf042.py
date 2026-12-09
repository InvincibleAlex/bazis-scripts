import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from PIL import Image
from test_wf04 import material,fixture
from wf.articles import catalog,visual
from wf.editorial import plan,section_height,CapacityError


class D09Tests(unittest.TestCase):
    def test_profile_is_editorial_hardware_even_with_material_source(self):
        data=fixture([material(),material(kind='profile_material')])
        data['states']['hardware']='captured'
        result=catalog(data,None)
        self.assertEqual(len(result['sections']['materials']),1)
        profile,=result['sections']['hardware']
        self.assertEqual(profile['native_kind'],'profile_material')
        self.assertEqual(profile['refs'][0]['section'],'materials')

    def test_unproven_role_reports_uid(self):
        with self.assertRaisesRegex(ValueError,'native-1'):
            catalog(fixture([material(kind='solid')]),None)

    def test_all_cards_on_one_page_and_empty_sections_release_space(self):
        data=fixture([material(code=str(i),name='Material cu denumire mai lungă') for i in range(12)])
        pages,_,_=plan(catalog(data,None),'Helvetica',1)
        self.assertEqual(len(pages),1)
        self.assertEqual(list(pages[0]),['materials'])
        self.assertEqual(sum(len(cards) for _,cards in pages[0]['materials']),12)
        self.assertLess(section_height(pages[0]),135)

    def test_large_multi_section_run_refuses_overflow(self):
        data=fixture([material(code=str(i),section=section,kind=role)
                      for section,role in [('materials','substrate'),('edges','edge'),('hardware','commercial')]
                      for i in range(65)])
        with self.assertRaisesRegex(CapacityError,'materials=65, edges=65, hardware=65'):
            plan(catalog(data,None),'Helvetica',1)

    def test_relative_absolute_same_asset(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            image=root/'Native.png'
            Image.new('RGB',(15,35)).save(image)
            self.assertEqual(visual(root,{'Native.png',str(image)})['status'],'verified')
