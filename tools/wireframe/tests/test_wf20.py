"""F1 lists the purchased product, not what it is made of."""
from hashlib import sha256
import unittest

from wf.articles import apply_commercial_specification, from_capture


def material(kind, name, code, quantity='1'):
    return (f'<ОсновнойМатериал><ID>1</ID><Наименование>{name}</Наименование><Код>{code}</Код>'
            f'<Класс>{kind}</Класс><ЕдИзм>buc.</ЕдИзм><Количество>{quantity}</Количество></ОсновнойМатериал>')


def node(kind, body='', children=''):
    return (f'<Объект><ТипОбъекта>{kind}</ТипОбъекта><Количество>1</Количество>{body}'
            f'<СписокЭлементов>{children}</СписокЭлементов></Объект>')


def specification(children):
    return (f'<Проект Версия="1"><Изделие><ТипОбъекта>Модель</ТипОбъекта><Количество>1</Количество>'
            f'<СписокЭлементов>{children}</СписокЭлементов></Изделие></Проект>').encode()


def capture(name='Suport cabluri\rSC60', scope='whole_model'):
    return dict(source=dict(scope=scope), objects=[
        dict(id='1', parent=None, role='assembly'),
        dict(id='2', parent='1', uid='20', role='assembly', name=name),
        dict(id='3', parent='2', uid='30', role='profile', name='Profil'),
        dict(id='4', parent='2', uid='40', role='profile', name='Profil')])


def apply(payload, children, **options):
    data = specification(children)
    result = apply_commercial_specification(from_capture(payload), data, sha256(data).hexdigest(),
                                            all_hardware=True, **options)
    return [(r['kind'], r.get('name'), r.get('quantity')) for r in result['rows']]


class PurchasedProductTests(unittest.TestCase):
    def test_product_of_any_class_replaces_its_profiles(self):
        product = node('Сборка', material('M9', 'Suport cabluri', 'SC60'))
        self.assertEqual(apply(capture(), product * 2), [('commercial', 'Suport cabluri', '2')])

    def test_contents_of_a_product_are_not_listed(self):
        screw = node('Фурнитура', material('M3', 'Surub', 'S1', '2'))
        foot = node('Сборка', material('M3', 'Talpica', 'T1'), node('Блок', '', screw))
        empty = dict(source=dict(scope='whole_model'), objects=[])
        self.assertEqual(apply(empty, foot), [('commercial', 'Talpica', '1')])
        self.assertEqual(apply(empty, foot + screw), [('commercial', 'Talpica', '1'), ('commercial', 'Surub', '2')])

    def test_product_stays_without_xml_match(self):
        rows = from_capture(capture(scope='selection'))['rows']
        self.assertEqual([(r['name'], r['code'], r['selected_component']) for r in rows],
                         [('Suport cabluri', 'SC60', True)])
        self.assertEqual(apply(capture(), ''), [('commercial', 'Suport cabluri', None)])

    def test_plain_group_of_profiles_keeps_its_profiles(self):
        rows = from_capture(capture(name='Cadru'))['rows']
        self.assertEqual([r['kind'] for r in rows], ['profile_material'] * 2)


if __name__ == '__main__':
    unittest.main()
