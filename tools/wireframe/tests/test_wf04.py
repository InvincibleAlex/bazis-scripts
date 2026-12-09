from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image
from wf.articles import catalog,from_capture,visual
from wf.editorial import plan,section_height,wrap


def fixture(rows):
    return dict(rows=rows,states=dict(materials='captured',edges='empty',hardware='empty'))


def material(**fields):
    return dict(dict(section='materials',name='Decor',code='0001',kind='substrate',
                     uid='native-1',thickness=18),**fields)


class ArticleTests(unittest.TestCase):
    def test_grouping_conserves_thickness_variants_and_codes(self):
        rows=[material(),material(uid='native-2'),material(thickness=25),
              material(code='0002'),material(variant=['finish']),material(kind='layer')]
        groups=catalog(fixture(rows),None)['sections']['materials']
        self.assertEqual(len(groups),5)
        self.assertEqual(sorted(len(g['refs']) for g in groups),[1,1,1,1,2])

    def test_uncoded_is_visible_and_never_grouped_by_name(self):
        groups=catalog(fixture([material(code=''),material(code='',uid='x')]),None)['sections']['materials']
        self.assertEqual(len(groups),2)
        self.assertTrue(all(g['identity_status']=='unresolved' for g in groups))

    def test_conflicting_missing_verified_and_escaping_images(self):
        with TemporaryDirectory() as folder:
            path=Path(folder)
            Image.new('RGB',(140,30)).save(path/'native.png')
            self.assertEqual(visual(path,{'native.png'})['size'],[140,30])
            self.assertEqual(visual(path,{'native.png','other.png'})['status'],'conflicting_native_paths')
            self.assertEqual(visual(path,{'other.png'})['status'],'missing_file')
            self.assertEqual(visual(path,{'../other.png'})['status'],'outside_library')

    def test_native_empty_and_unavailable(self):
        payload=dict(objects=[dict(uid='1',role='panel',appearance=dict(Butts=dict(state='empty')))])
        self.assertEqual(from_capture(payload)['states']['edges'],'empty')
        payload['objects'][0]['appearance']={}
        self.assertEqual(from_capture(payload)['states']['edges'],'incomplete')

    def test_long_tokens_no_truncation(self):
        label='ABC'*100
        self.assertEqual(''.join(wrap(label,20,'Helvetica',7.8)),label)

    def test_many_cards_keep_every_row_and_reserve_page_space(self):
        evidence=fixture([material(code=str(i),name='Decor de test nume lung '*3) for i in range(180)])
        with self.assertRaisesRegex(ValueError,'D09'):
            plan(catalog(evidence,None),'Helvetica',1)
