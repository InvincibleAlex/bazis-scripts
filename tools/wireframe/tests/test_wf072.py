import unittest

from wf.articles import catalog, from_capture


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
