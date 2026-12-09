import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from PIL import Image,PngImagePlugin
from wf.library_index import LibraryIndex


class PersistentLibraryTests(unittest.TestCase):
    def test_update_reuses_existing_and_tracks_change_and_deletion(self):
        with TemporaryDirectory() as tmp:
            base=Path(tmp)
            lib=base/'textures';lib.mkdir()
            image=lib/'0001.png'
            Image.new('RGB',(11,7)).save(image)
            db=LibraryIndex(lib,base/'inventory.json')
            self.assertEqual(db.update()['added'],1)
            self.assertEqual(db.update()['reused'],1)
            Image.new('RGB',(12,8)).save(image)
            self.assertEqual(db.update()['changed'],1)
            image.unlink()
            self.assertEqual(db.update()['removed'],1)

    def test_registry_uses_literal_identity_not_normalized_filename(self):
        with TemporaryDirectory() as tmp:
            base=Path(tmp)
            lib=base/'textures';lib.mkdir()
            info=PngImagePlugin.PngInfo()
            info.add_text('Description','native description')
            Image.new('RGB',(11,7)).save(lib/'A_B.png',pnginfo=info)
            (lib/'inventory.json').write_text(json.dumps(dict(verified_image_integrity=True,
                results=[dict(article='A B',name='Decor',manufacturer='Supplier',file='A_B.png',
                              status='ok',pixels=[11,7])])),encoding='utf8')
            db=LibraryIndex(lib,base/'cache.json')
            db.update()
            self.assertEqual(db.records['A_B.png']['descriptions']['Description'],'native description')
            self.assertEqual(db.resolve('materials','Decor, Supplier','a b',[])['status'],'verified')
            self.assertEqual(db.resolve('materials','Decor, Supplier','AB',[])['status'],'candidate_only')
            self.assertEqual(db.resolve('edges','Decor, Supplier','a b',[])['status'],'candidate_only')

    def test_duplicate_names_remain_candidates(self):
        with TemporaryDirectory() as tmp:
            base=Path(tmp);lib=base/'textures';lib.mkdir()
            for folder in ('one','two'):
                original=lib/folder
                original.mkdir()
                Image.new('RGB',(3,3)).save(original/'K_2.png')
            db=LibraryIndex(lib,base/'cache.json')
            db.update()
            result=db.resolve('hardware','Part','K 2',[])
            self.assertEqual(result['status'],'candidate_only')
            self.assertEqual(result['candidates'],['one/K_2.png','two/K_2.png'])
