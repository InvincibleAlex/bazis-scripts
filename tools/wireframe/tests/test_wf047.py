import unittest

from wf.library_index import editorial_edge_decor


class EdgeDecorTests(unittest.TestCase):
    def setUp(self):
        self.edge=dict(code='COD 55',variant=['band-sign',23],thickness=0.8,
                       name='Cant ABS Decor Proba COD 55 23 x 0.8 mm')
        self.panel=dict(code='COD 55',name='Pal, Decor Proba COD 55, 18 mm, Maker',
                        visual=dict(status='verified',sha256='digest',path='arbitrary.png'))

    def test_exact_decoration_returns_editorial_evidence(self):
        image,reason=editorial_edge_decor(self.edge,[self.panel])
        self.assertIsNone(reason)
        self.assertEqual(image['scope'],'F01_editorial_only')
        self.assertEqual(image['edge_manufacturer_status'],'not_demonstrated')

    def test_no_merge_or_substitute_on_different_finish(self):
        different=dict(self.panel,name='Pal, Decor Proba COD 56, 18 mm, Maker')
        self.assertEqual(editorial_edge_decor(self.edge,[different])[1],'no_exact_panel_decor_and_finish')
        different=dict(self.edge,thickness=2)
        self.assertEqual(editorial_edge_decor(different,[self.panel])[1],'edge_label_dimensions_conflict')

    def test_incompatible_manufacturer_keeps_candidate_unresolved(self):
        ambiguous=dict(self.panel,name='Pal, Decor Proba COD 55, 18 mm, Other Maker')
        self.assertEqual(editorial_edge_decor(self.edge,[self.panel,ambiguous])[1],'ambiguous_decor_manufacturer')
