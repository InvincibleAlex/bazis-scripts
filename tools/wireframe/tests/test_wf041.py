from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image
from wf.articles import visual,product_wireframe
from wf.editorial import sample_rect


class VisualTests(unittest.TestCase):
    def test_cover_and_contain_keep_ratio_without_rotation(self):
        for cover in (True,False):
            x,y,w,h=sample_rect(3,9,45,9,cover)
            self.assertAlmostEqual(w/h,1/3)
            self.assertAlmostEqual(x+w/2,22.5)
            self.assertAlmostEqual(y+h/2,4.5)
            self.assertEqual(w>=45,cover)
            self.assertEqual(h>9,cover)

    def test_absolute_relative_and_invalid_bytes(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/'valid.png').parent.mkdir(exist_ok=True)
            Image.new('RGB',(15,35)).save(root/'valid.png')
            self.assertEqual(visual(root,{str(root/'valid.png')})['sha256'],
                             visual(root,{'valid.png'})['sha256'])
            (root/'broken.jpg').write_bytes(b'broken')
            self.assertEqual(visual(root,{'broken.jpg'})['status'],'undecodable_file')

    def test_wireframe_requires_complete_finite_leaf_evidence(self):
        a,b=dict(x=0,y=0,z=0),dict(x=4,y=0,z=0)
        geo=dict(coordinate_space='global',count=2,vertex_count=3,edges=[
            dict(index=0,points_global_mm=[a],native_data=dict(values=dict(Count=1))),
            dict(index=1,points_global_mm=[a,b])])
        proof=dict(uid='synthetic',source='fixture',child_count=0,geometry=geo)
        self.assertEqual(product_wireframe(proof)['segment_count'],1)
        geo['vertex_count']=4
        self.assertEqual(product_wireframe(proof)['status'],'incomplete_product_geometry')
