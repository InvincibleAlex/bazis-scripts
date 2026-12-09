import unittest

from test_wf04 import fixture, material
from wf.articles import catalog


class FakeLibrary:
    """Stands in for the texture index: what is 'on disk' is decided by the test."""
    def __init__(self, database_picture_ok, editorial_ok=True):
        self.database_picture_ok = database_picture_ok
        self.editorial_ok = editorial_ok

    def read_visual(self, paths):
        if self.database_picture_ok:
            return dict(status='verified', kind='image', path=next(iter(paths)), sha256='db', bytes=b'')
        return dict(status='missing_file')

    def explicit_visual(self, section, name, code, variant=()):
        return dict(status='verified', kind='image', sha256='editorial', bytes=b'',
                    method='verified_local_hardware_image') if self.editorial_ok else None

    def resolve(self, section, name, code, paths, variant=()):
        return dict(status='no_verified_path')


def hardware_visual(library):
    row = material(section='hardware', kind='commercial', code='9137992', name='Balama', uid='h1',
                   thickness=None, bazis_thumbnail='Texturi Feronerie/Balama.jpg')
    data = fixture([row])
    data['states']['hardware'] = 'captured'
    return catalog(data, None, library=library)['sections']['hardware'][0]['visual']


class PicturePriorityTests(unittest.TestCase):
    def test_database_picture_wins_over_editorial_register(self):
        self.assertEqual(hardware_visual(FakeLibrary(True))['method'], 'bazis_material_id_texture')

    def test_editorial_register_is_used_when_database_picture_is_missing(self):
        self.assertEqual(hardware_visual(FakeLibrary(False))['method'], 'verified_local_hardware_image')

    def test_no_picture_anywhere_stays_without_picture(self):
        self.assertNotEqual(hardware_visual(FakeLibrary(False, editorial_ok=False))['status'], 'verified')


if __name__ == '__main__':
    unittest.main()
