import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image

from wf.catalog_assets import apply_catalog_assets, candidate_pages, evidence_grade


class CatalogAssetTests(unittest.TestCase):
    def test_rejected_candidate_is_reused_without_a_catalog_search(self):
        with TemporaryDirectory() as tmp:
            index = Path(tmp) / 'index.json'
            index.write_text(json.dumps(dict(schema='paic.catalog.library/1', files={}, products=[])))
            decision = dict(section='hardware', code='ZX42', name='Mechanical pin', variant=[],
                            state='image_incompatible', reason='Electric actuator',
                            candidates=[dict(code='EX99', state='image_incompatible')])
            index.with_name('f01-decisions.json').write_text(json.dumps(
                dict(schema='paic.catalog.f01-decisions/1', decisions=[decision])))
            article = dict(code='ZX42', name='Mechanical pin', variant=[],
                           visual={'status': 'no_verified_path'})
            with patch('wf.catalog_assets.candidate_pages', side_effect=AssertionError('rescanned')):
                apply_catalog_assets({'sections': {'hardware': [article]}}, index)
            self.assertEqual(article['visual']['resolution']['state'], 'image_incompatible')
            self.assertNotEqual(article['visual']['status'], 'verified')

    def test_family_image_rejects_a_different_finish(self):
        row = dict(model_code='X', code='Y', association='D', official_family=True,
                   evidence='manufacturer catalogue', checks={field: [field, field] for field in
                   ('manufacturer', 'family', 'visible_form', 'visible_finish')})
        self.assertEqual(evidence_grade(row), 'D')
        row['checks']['visible_finish'] = ['black', 'silver']
        self.assertIsNone(evidence_grade(row))

    def test_commercial_equivalence_requires_independent_variant_and_components(self):
        row = dict(model_code='Internal', code='External', association='B', identity_source='fixture',
                   checks={field: [field, field] for field in
                           ('manufacturer', 'family', 'construction', 'dimensions', 'components')})
        self.assertEqual(evidence_grade(row), 'B')
        row['checks']['construction'] = ['self-close', 'push-to-open']
        self.assertIsNone(evidence_grade(row))

    def test_generic_class_is_limited_to_matching_standard_parts(self):
        row = dict(model_code='Internal', code='External', association='C', standard='wood_dowel',
                   checks={field: [field, field] for field in ('type', 'geometry', 'dimensions', 'material')})
        self.assertEqual(evidence_grade(row), 'C')
        row['checks']['dimensions'] = ['8 × 30', '8 × 40']
        self.assertIsNone(evidence_grade(row))
        row['association'] = 'A'
        self.assertIsNone(evidence_grade(row))

    def test_short_code_requires_product_context(self):
        article = dict(code='101', name='Conector Minifix ceramic')
        data = {'editions': {'ed': dict(supplier='Fixture', edition='One', pages=[
            dict(page=1, lines=[dict(text='101', codes=[])]),
            dict(page=2, lines=[dict(text='101 Conector Minifix', codes=[])]),
        ])}}
        self.assertEqual([row['page'] for row in candidate_pages(data, {'ed'}, article)], [2])

    def test_exact_variant_integrity_and_existing_asset(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            image = root / 'image.png'
            Image.new('RGB', (41, 39)).save(image)
            row = dict(catalog_sha256='edition', model_code='ZT 01', model_name='Carrier',
                       model_variant=['dark'], product_path=image.name,
                       sha256=hashlib.sha256(image.read_bytes()).hexdigest())
            index = root / 'index.json'
            index.write_text(json.dumps(dict(schema='paic.catalog.library/1',
                files={'file.pdf': {'sha256': 'edition'}},
                editions={'edition': {'pages': []}}, products=[row])))
            articles = {'sections': {'hardware': [
                dict(code='ZT 01', name='Carrier', variant=['dark'], visual={'status':'no_verified_path'}),
                dict(code='ZT 01', name='Carrier', variant=['light'], visual={'status':'no_verified_path'}),
                dict(code='ZT 01', name='Carrier', variant=['dark'], visual={'status':'verified','test':True}),
                dict(code='ZT 01', name='Carrier', variant=['dark'], visual={'status':'verified','kind':'native_wireframe'}),
            ]}}
            apply_catalog_assets(articles, index)
            results = [item['visual'] for item in articles['sections']['hardware']]
            self.assertEqual(results[0]['method'], 'verified_supplier_catalog_photo')
            self.assertEqual(results[1]['status'], 'no_verified_path')
            self.assertTrue(results[2]['test'])
            self.assertEqual(results[3]['sha256'], results[0]['sha256'])
            image.write_bytes(b'changed')
            articles['sections']['hardware'][0]['visual'] = {'status': 'no_verified_path'}
            apply_catalog_assets(articles, index)
            self.assertEqual(articles['sections']['hardware'][0]['visual']['catalog_status'],
                             'catalog_integrity_failed')
