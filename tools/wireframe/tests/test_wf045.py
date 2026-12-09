from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from PIL import Image
from wf.resource_registry import ResourceIndex


class ResourceIndexTests(unittest.TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.path=self.root/'X_01.png'
        Image.new('RGB',(13,17)).save(self.path)
        self.identity=dict(section='materials',name='Board exact',code='X 01',manufacturer='Supplier',variant=['finish'])
        self.row=dict(identity=self.identity,verification='verified',source='document',root='textures',
                      path=self.path.name,sha256=sha256(self.path.read_bytes()).hexdigest(),decor_key='Supplier / X 01 / finish')

    def test_filename_does_not_verify(self):
        ix=ResourceIndex({'textures':self.root})
        self.assertEqual(ix.resolve(self.identity)['status'],'candidate_only')

    def test_exact_registry_and_ambiguity(self):
        self.assertEqual(ResourceIndex({'textures':self.root},[self.row]).resolve(self.identity)['status'],'verified')
        self.assertEqual(ResourceIndex({'textures':self.root},[self.row]*2).resolve(self.identity)['status'],'ambiguous_registry')
        self.assertEqual(ResourceIndex({'textures':self.root},[self.row]).resolve(dict(self.identity,variant=['different']))['status'],'candidate_only')

    def test_source_hash_required_and_conflict_detected(self):
        for change,status in ((dict(sha256=''), 'documented_pending_verification'),(dict(sha256='invalid'),'registry_hash_mismatch')):
            with self.subTest(status=status):
                ix=ResourceIndex({'textures':self.root},[dict(self.row,**change)])
                self.assertEqual(ix.resolve(self.identity)['status'],status)

    def test_decor_fallback_is_editorial_and_explicit(self):
        edge=dict(section='edges',name='ABS exact',code='EDGE-Z',variant=[23,2])
        link=dict(identity=edge,target=dict(self.identity,decor_key=self.row['decor_key']),
                  decor_key=self.row['decor_key'],verification='verified',source='match approval')
        ix=ResourceIndex({'textures':self.root},[self.row],[link])
        self.assertEqual(ix.resolve(edge)['scope'],'F01_editorial_only')
        self.assertEqual(ix.resolve(dict(edge,variant=[23,1]))['status'],'unavailable')

    def test_native_relative_and_absolute_alias(self):
        ix=ResourceIndex({'textures':self.root})
        result=ix.resolve(self.identity,'textures',[self.path.name,str(self.path)])
        self.assertEqual((result['method'],result['status']),('native_material_path','verified'))
