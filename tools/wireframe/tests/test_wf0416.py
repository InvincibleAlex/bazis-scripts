import unittest

from wf.articles import catalog, native_color_sample


def substrate(value):
    fields = {key: dict(state='available', value=item) for key, item in
              dict(MaterialName='Fixture\rF1', Path='', ColorUse=True, DiffuseColor=value).items()}
    fields['TextureObject'] = {'state': 'absent'}
    return dict(uid='144', name='Fixture', code='F1', section='materials', kind='substrate',
                native_attributes={'material': {'fields': fields}})


class NativeColorTests(unittest.TestCase):
    def test_windows_colorref_order_and_black(self):
        self.assertEqual(native_color_sample('Fixture', 'F1', [substrate(0x563412)])['rgb'],
                         [0x12, 0x34, 0x56])
        self.assertEqual(native_color_sample('Fixture', 'F1', [substrate(0)])['rgb'], [0, 0, 0])

    def test_unproved_or_inconsistent_color_is_rejected(self):
        self.assertIsNone(native_color_sample('Fixture', 'F1', [substrate(0x1FFFFFFF)]))
        self.assertIsNone(native_color_sample('Fixture', 'F1', [substrate(0), substrate(1)]))
        self.assertIsNone(native_color_sample('Fixture', 'Other', [substrate(0)]))

    def test_texture_path_prevents_color_fallback(self):
        row = substrate(0)
        row['texture'] = 'not_available.png'
        out = catalog(dict(rows=[row], states={}), None)
        self.assertNotEqual(out['sections']['materials'][0]['visual'].get('kind'), 'native_color')
