import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest import mock
from PIL import Image
from wf import bazis_thumbnails
from wf.library_index import LibraryIndex


class FastLibraryScanTests(unittest.TestCase):
    def test_scan_matches_os_walk_order_and_skips_non_images(self):
        with TemporaryDirectory() as tmp:
            base=Path(tmp);lib=base/'textures';(lib/'b'/'c').mkdir(parents=True);(lib/'a').mkdir()
            for rel in ('z.png','a/x.jpg','b/y.PNG','b/c/w.bmp'):
                Image.new('RGB',(2,2)).save(lib/rel,format='PNG')
            (lib/'b'/'note.txt').write_text('x')
            db=LibraryIndex(lib,base/'cache.json')
            db.update()
            expected=[]
            for folder,dirs,files in os.walk(db.root):
                for name in files:
                    if os.path.splitext(name)[1].casefold() in ('.png','.jpg','.bmp'):
                        expected.append((Path(folder)/name).relative_to(db.root).as_posix())
            self.assertEqual(list(db.records),expected)

    def test_old_five_part_stamps_are_reused(self):
        with TemporaryDirectory() as tmp:
            base=Path(tmp);lib=base/'textures';lib.mkdir()
            Image.new('RGB',(3,3)).save(lib/'one.png')
            cache=base/'cache.json'
            db=LibraryIndex(lib,cache)
            db.update()
            data=json.loads(cache.read_text(encoding='utf8'))
            data['images']['one.png']['stamp']+=[123,456]
            cache.write_text(json.dumps(data),encoding='utf8')
            stats=LibraryIndex(lib,cache).update()
            self.assertEqual((stats['reused'],stats['inspected']),(1,0))


class DatabaseAddressTests(unittest.TestCase):
    def setUp(self):
        bazis_thumbnails._settings=None
        self.addCleanup(setattr,bazis_thumbnails,'_settings',None)

    def settings(self,address):
        bazis_thumbnails._settings=dict(server='SRV',port=1,database='db',address=address,password=lambda:'p')

    def test_connects_by_resolved_address(self):
        with mock.patch('socket.gethostbyname',return_value='10.0.0.5'):
            self.assertEqual(bazis_thumbnails.server_address('SRV'),'10.0.0.5')
        self.settings('10.0.0.5')
        with mock.patch('firebirdsql.connect',return_value='ok') as connect:
            self.assertEqual(bazis_thumbnails.open_database(),'ok')
        self.assertEqual(connect.call_args.kwargs['host'],'10.0.0.5')

    def test_falls_back_to_name_when_address_fails(self):
        with mock.patch('socket.gethostbyname',side_effect=OSError):
            self.assertEqual(bazis_thumbnails.server_address('SRV'),'SRV')
        self.settings('10.0.0.5')
        with mock.patch('firebirdsql.connect',side_effect=[OSError('x'),'ok']) as connect:
            self.assertEqual(bazis_thumbnails.open_database(),'ok')
        self.assertEqual([c.kwargs['host'] for c in connect.call_args_list],['10.0.0.5','SRV'])


if __name__=='__main__':
    unittest.main()
