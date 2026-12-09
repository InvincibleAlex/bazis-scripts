import unittest

from wf.articles import catalog, from_capture


class Wireframe07Tests(unittest.TestCase):
    def test_coded_components_reduce_uncoded_schemes_and_keep_uids(self):
        def tree(uid, children):
            return dict(role='hardware', uid=uid, hardware_inventory=dict(state='read', nodes=[
                dict(uid=uid, parent=None, name='Assembly', children=len(children), edges=4),
                *children,
            ]))

        dowel=dict(name='Wood dowel 8 × 30\rWD830', parent=0, edges=4)
        payload=dict(objects=[
            tree('a', [dict(dowel, uid='1'), dict(uid='2', name='Auxiliary', parent=0, auxiliary=True)]),
            tree('b', [dict(dowel, uid='3'), dict(uid='4', name='Wood dowel 8 × 40\rWD840',
                                               parent=0, edges=4)]),
        ])
        result=catalog(from_capture(payload), None)
        cards=result['sections']['hardware']
        self.assertEqual([c['code'] for c in cards], ['WD830', 'WD840'])
        self.assertEqual({r['uid'] for r in cards[0]['refs']}, {'1','3'})
        self.assertEqual(len(result['hardware_trees'][0]['inventory']['nodes']), 3)

    def test_material_roles_share_card_and_keep_conflicting_evidence(self):
        support=dict(section='materials', name='Panel A', code='P-A', kind='substrate',
                     thickness=18, texture='support.jpg', uid='p')
        layer=dict(support, kind='layer', texture='layer.jpg', uid='q')
        result=catalog(dict(rows=[support, layer, dict(layer,thickness=12)],states={}),
                       None, combine_panel_roles=True)
        cards=result['sections']['materials']
        self.assertEqual([a['thickness'] for a in cards], [12,18])
        self.assertEqual(cards[1]['native_roles'], ['layer','substrate'])
        self.assertEqual(cards[1]['visual']['native_paths'], ['layer.jpg','support.jpg'])
