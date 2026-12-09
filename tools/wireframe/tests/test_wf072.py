import unittest

from wf.articles import catalog, from_capture
from wf.capture import Geometry
from wf.f03 import plan


def field(value):
    return dict(state='available',value=value)


class Wf072(unittest.TestCase):
    def test_profile_groups_only_matching_sections_and_retains_measurements(self):
        objects=[]
        for uid,length,radius in [('1',700,10),('2',900,10),('3',700,12)]:
            objects.append(dict(uid=uid,role='profile',appearance=dict(
                object=dict(MaterialName=field('Rail, black'),Thickness=field(length)),
                profile_section=[['circle',[0,0],radius]],
                material=dict(identity_match=True,fields={key:field(value) for key,value in dict(
                    MaterialName='Rail, black',Path='',ColorUse=True,DiffuseColor=0,
                    TransparentValue=0).items()}))))
        cards=catalog(from_capture(dict(objects=objects)),None)['sections']['hardware']
        self.assertEqual(len(cards),2)
        self.assertEqual([r['Thickness'] for r in cards[0]['profile_instances']],[700,900])

    def test_native_colour_outranks_inactive_texture_reference(self):
        fields=dict(MaterialName=field('Paint\rP1'),ColorUse=field(True),
                    DiffuseColor=field(0x123456),Path=field('stale.jpg'),
                    TextureObject=dict(state='absent'))
        row=dict(uid='1',section='materials',kind='substrate',name='Paint',code='P1',
                 texture='stale.jpg',native_attributes=dict(material=dict(fields=fields)))
        sample=catalog(dict(rows=[row],states={}),None)['sections']['materials'][0]['visual']
        self.assertEqual(sample['rgb'],[0x56,0x34,0x12])
        self.assertEqual(sample['native_paths'],['stale.jpg'])

    @staticmethod
    def _plan(nested):
        # a and b: 100 mm wide, 10 mm apart. s: 100 mm wide, mounted 300 mm up.
        g=Geometry()
        groups={}
        for uid,x,y in [('a',0,0),('b',110,0),('s',0,300)]:
            edges=[((x,y,0),(x+100,y+100,0))]
            g.append((uid,'panel',1,edges))
            g.uids[uid]=uid
            g.edge_indexes[uid]=[0]
            parent='d' if nested and uid!='s' else None
            groups[uid]=dict(parent=parent,name='Corp '+uid.upper(),members=[(uid,edges,[0])])
        if nested:
            groups['d']=dict(parent=None,name='Corp D',members=groups['a']['members']+groups['b']['members'])
        result=plan(g,(groups,[]),((1,0,0),(0,1,0)),'front')
        rows=[r for lanes in result['rails'].values() for lane in lanes for r in lane]
        return result,rows

    def test_hierarchical_chains_preserve_gaps(self):
        # Modules inside one cabinet: each keeps its own width; the 10 mm gap
        # is not invented as a dimension and does not join their chains.
        result,rows=self._plan(nested=True)
        modules=[r for r in rows if r['level']=='module' and r['axis']==0]
        self.assertEqual(sorted((r['scope'],r['value_mm']) for r in modules),[('a',100),('b',100)])
        self.assertTrue(all(r['parent']=='d' for r in modules))
        self.assertNotEqual(modules[0]['chain_id'],modules[1]['chain_id'])
        self.assertFalse(any(r['value_mm']==10 for r in modules))
        self.assertTrue(any(r['scope']=='d' and r['value_mm']==210 and r['label']=='Corp D' for r in rows))
        self.assertTrue(any(r['scope']=='assembly_base:s' and r['value_mm']==300
                            and r['level']=='mount_level' and r['origin']=='G0' for r in rows))
        self.assertTrue(all(c['extent_mm']==c['sum_mm'] for c in result['chains']))

    def test_separate_cabinets_chain_with_measured_gap(self):
        # Separate cabinets side by side: one closed chain 100 + 10 + 100 = 210,
        # with the cabinet names on their widths.
        result,rows=self._plan(nested=False)
        gap=[r for r in rows if r['role']=='assembly_separation']
        self.assertEqual([r['value_mm'] for r in gap],[10])
        chain=next(c for c in result['chains'] if c['id']==gap[0]['chain_id'])
        self.assertEqual([r['value_mm'] for r in chain['rows']],[100,10,100])
        self.assertEqual(chain['extent_mm'],210)
        self.assertEqual([r['label'] for r in chain['rows'] if r['role']=='assembly_width'],['Corp A','Corp B'])
        self.assertTrue(any(r['scope']=='assembly_base:s' and r['value_mm']==300 for r in rows))
        self.assertTrue(all(c['extent_mm']==c['sum_mm'] for c in result['chains']))
