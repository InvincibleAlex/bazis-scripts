from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image
from test_wf04 import fixture, material
from wf.articles import apply_candidate_preview, catalog
from wf.editorial import plan, section_height


class Layout043Tests(unittest.TestCase):
    def test_compact_and_dense_recover_missing_sample_space(self):
        rows=catalog(fixture([material(code=str(i)) for i in range(8)]),None)
        heights={}
        for mode in ('editorial','compact','dense'):
            pages,size,_=plan(rows,'Helvetica',1,mode=mode)
            self.assertEqual(size,7.8)
            self.assertEqual(sum(len(cards) for _,cards in pages[0]['materials']),8)
            heights[mode]=section_height(pages[0],mode)
        self.assertLess(heights['dense'],heights['compact'])
        self.assertLess(heights['compact'],heights['editorial'])

    def test_equivalent_panel_roles_merge_without_losing_uid_or_role(self):
        result=catalog(fixture([material(uid='first'),material(uid='second',kind='layer')]),
                       None,combine_panel_roles=True)
        group,=result['sections']['materials']
        self.assertEqual(group['native_roles'],['layer','substrate'])
        self.assertEqual({r['uid'] for r in group['refs']},{'first','second'})

    def test_variant_or_gauge_prevents_merge(self):
        result=catalog(fixture([material(),material(kind='layer',thickness=19),
                                material(kind='layer',variant=['other'])]),
                       None,combine_panel_roles=True)
        self.assertEqual(len(result['sections']['materials']),3)

    def test_candidate_asset_requires_matching_hash_and_keeps_unconfirmed_status(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            p=root/'candidate.png'
            Image.new('RGB',(14,25)).save(p)
            result=catalog(fixture([material()]),root)
            candidate=dict(name='Decor',code='0001',thickness=18,path=p.name,sha256='wrong')
            with self.assertRaisesRegex(ValueError,'dovezii'):
                apply_candidate_preview(result,[candidate],root)
            candidate['sha256']=sha256(p.read_bytes()).hexdigest()
            apply_candidate_preview(result,[candidate],root)
            self.assertTrue(result['candidate_preview'])
            self.assertEqual(result['sections']['materials'][0]['visual']['status'],'candidate_preview')
