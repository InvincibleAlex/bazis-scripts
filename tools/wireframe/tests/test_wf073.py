import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw
from wf.articles import catalog, from_capture
from wf.editorial import raster_image
from wf.render import inspect_viewport_picture, load_viewport_picture


class Wf073(unittest.TestCase):
    def test_native_picture_crop_and_local_cache(self):
        with TemporaryDirectory() as folder:
            p=Path(folder)/'viewport.png'
            image=Image.new('RGBA',(200,120),(0,0,0,0))
            ImageDraw.Draw(image).rectangle((25,10,174,109),fill='blue')
            image.save(p)
            raster,diagnostic=load_viewport_picture(p,{'method':'manual_import'})
            self.assertEqual(diagnostic['crop_pixels'],[23,8,177,112])
            self.assertEqual(diagnostic['content_pixels'],[2,2,152,102])
            self.assertEqual(diagnostic['scale'],'not_geometrically_verified')
            for _ in range(2):
                prepared,w,h=raster_image(raster,60,40,False,cache_dir=Path(folder)/'rasters')
                self.assertAlmostEqual(w,154*40/104)
                self.assertEqual(h,40)
                self.assertEqual(prepared.getSize(),(154,104))
            self.assertEqual(len(list((Path(folder)/'rasters').iterdir())),1)
            image=Image.new('RGB',(20,12),'gray')
            ImageDraw.Draw(image).rectangle((2,2,16,8),fill='blue')
            image.save(p)
            with self.assertRaisesRegex(ValueError,'fundal'):
                load_viewport_picture(p,{})
            _,accepted=load_viewport_picture(p,{'background_accepted':True})
            self.assertEqual(accepted['crop_pixels'],[0,0,20,12])
            self.assertEqual(accepted['source_pixels'],[20,12])

    def test_viewport_errors_have_separate_categories(self):
        with TemporaryDirectory() as folder:
            path=Path(folder)/'viewport.png'
            path.write_bytes(b'invalid picture')
            self.assertEqual(inspect_viewport_picture(path)[1]['category'],'format')
            Image.new('RGB',(1,20),'white').save(path)
            self.assertEqual(inspect_viewport_picture(path)[1]['category'],'resolution')
            Image.new('RGB',(20,20),'white').save(path)
            self.assertEqual(inspect_viewport_picture(path)[1]['category'],'content')

    def test_gradient_crop_preserves_all_interior_pixels(self):
        with TemporaryDirectory() as folder:
            path=Path(folder)/'gradient.bmp'
            image=Image.new('RGB',(120,60))
            draw=ImageDraw.Draw(image)
            for y in range(60):
                draw.line((0,y,119,y),fill=(70+y,90,110))
            draw.rectangle((32,7,77,51),outline='red')
            image.save(path)
            result,diagnostic=inspect_viewport_picture(path)
            self.assertEqual(diagnostic['crop_pixels'],[30,5,80,54])
            self.assertEqual(diagnostic['crop_method'],'exact_symmetric_gradient_exterior_crop')
            self.assertEqual(result.crop(tuple(diagnostic['content_pixels'])).tobytes(),
                             image.crop((32,7,78,52)).tobytes())
            self.assertEqual(result.getpixel((0,0)),(255,255,255))

    def test_mirror_sample_is_not_a_texture_or_an_inventory_gap(self):
        appearance=dict(object={'MaterialName':dict(state='available',value='Oglindă clară\r0000')},
                        Butts=dict(state='empty'),Plastics=dict(state='empty'))
        evidence=from_capture(dict(objects=[dict(uid='1',role='panel',appearance=appearance)]))
        articles=catalog(evidence,None)
        self.assertEqual(articles['states']['materials'],'captured')
        self.assertEqual(articles['sections']['materials'][0]['visual']['material_class'],'mirror')
        self.assertFalse(articles['sections']['materials'][0]['visual']['photographic'])
