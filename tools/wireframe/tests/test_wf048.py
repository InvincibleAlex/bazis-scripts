from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

from wf.asset_candidates import AssetCandidates
from wf.library_index import LibraryIndex


class WF048Tests(unittest.TestCase):
    def test_discovery_uses_token_boundaries_and_metadata(self):
        index = AssetCandidates({
            'Maker/Mount AB-12 bracket.jpg': {},
            'Maker/AB-123.jpg': {},
            'Maker/other.jpg': {'xmp': 'Code AB 12 Author Maker'},
        })
        hits = index.find('Special fixture', 'AB 12')
        self.assertEqual({hit['relative'] for hit in hits},
                         {'Maker/Mount AB-12 bracket.jpg', 'Maker/other.jpg'})

    def test_unconfirmed_even_if_unique(self):
        with TemporaryDirectory() as folder:
            root = Path(folder) / 'assets'
            root.mkdir()
            Image.new('RGB', (3, 4)).save(root / 'AB12.png')
            index = LibraryIndex(root, Path(folder) / 'index.json')
            index.update()
            result = index.resolve('hardware', 'Bracket', 'AB12', set())
            self.assertEqual(result['status'], 'candidate_only')
            self.assertNotIn('bytes', result)

    def test_editorial_register_hash_and_scope(self):
        with TemporaryDirectory() as folder:
            root = Path(folder) / 'assets'
            root.mkdir()
            Image.new('RGB', (3, 4)).save(root / 'fixture.png')
            row = dict(name='Board', code='A-51', relative='fixture.png', sha256='invalid')
            index = LibraryIndex(root, Path(folder) / 'index.json', editorial_register=[row])
            index.update()
            self.assertEqual(index.resolve('materials', 'Board', 'A-51', set())['status'],
                             'documentary_file_mismatch')
            row['sha256'] = index.records['fixture.png']['sha256']
            result = index.resolve('materials', 'Board', 'A-51', set())
            self.assertEqual((result['status'], result['scope']), ('verified', 'F01_editorial_only'))
            self.assertNotEqual(index.resolve('hardware', 'Board', 'A-51', set())['status'],
                                'verified')
