import inspect
import json
import unittest
from unittest import mock

import render_wireframe
from render_wireframe import HARDWARE_FILTER, hide_hardware_connectors
from wf.articles import hide_connectors


def row(code, name, *ids):
    return dict(section='hardware', kind='commercial', code=code, name=name, material_ids=list(ids))


GROUPS = {'1': ['Diblu lemn', '04 Îmbinări', 'Feronerie'],
          '2': ['Minifix', 'Hettich', 'Feronerie'],
          '3': ['V6', 'Sistem Quadro', 'Feronerie'],
          '4': ['Aplicata', 'Balama Sensys 110°', 'Feronerie']}
RULES = {'ascunde_grupe': ['04 Imbinari', 'Minifix'], 'ascunde_coduri': ['X9'], 'arata_coduri': ['DL830']}


class HardwareFilterTests(unittest.TestCase):
    """F1 hides connectors by BAZIS material group; slides, hinges and the rest stay."""

    def evidence(self):
        return dict(rows=[row('DL830', 'Diblu 8x30', '1'), row('D2', 'Diblu 8x35', '1'),
                          row('R', 'Rastex', '2'), row('Q', 'Glisieră Quadro', '3'),
                          row('S', 'Balama Sensys', '4'), row('X9', 'Șurub special', '3'),
                          row('N', 'Fără ID'), dict(section='materials', code='M', name='PAL')])

    def test_groups_at_any_level_hide_connectors_without_case_or_diacritics(self):
        evidence = self.evidence()
        hidden = hide_connectors(evidence, GROUPS, RULES)
        self.assertEqual(sorted(r['code'] for r in hidden), ['D2', 'R', 'X9'])
        kept = [r['code'] for r in evidence['rows']]
        self.assertEqual(kept, ['DL830', 'Q', 'S', 'N', 'M'])  # code to show wins; no id keeps the row
        self.assertEqual(evidence['hidden_hardware'][0]['groups'][1], '04 Îmbinări')

    def test_mixed_ids_stay_and_missing_groups_hide_nothing(self):
        evidence = dict(rows=[row('A', 'Amestec', '1', '3')])
        self.assertEqual(hide_connectors(evidence, GROUPS, RULES), [])
        evidence = self.evidence()
        self.assertEqual([r['code'] for r in hide_connectors(evidence, {}, RULES)], ['X9'])

    def test_group_to_show_wins_inside_a_hidden_group(self):
        groups = {'5': ['Clamex', 'Lamello', 'Conectori', '04 Imbinari'], '6': ['Excentrici', 'Conectori', '04 Imbinari']}
        evidence = dict(rows=[row('L', 'Lamello Clamex', '5'), row('E', 'Excentric', '6')])
        hidden = hide_connectors(evidence, groups, dict(ascunde_grupe=['04 Imbinari'], arata_grupe=['Lamello']))
        self.assertEqual([r['code'] for r in hidden], ['E'])

    def test_shipped_filter_lists_the_connector_groups(self):
        rules = json.loads(HARDWARE_FILTER.read_text(encoding='utf-8'))
        self.assertIn('04 Imbinari', rules['ascunde_grupe'])
        self.assertIn('Minifix', rules['ascunde_grupe'])
        self.assertEqual(rules['arata_grupe'], ['Lamello'])
        self.assertEqual(rules['arata_coduri'], [])

    def test_export_applies_the_filter(self):
        self.assertIn('hide_hardware_connectors(evidence,xml)', inspect.getsource(render_wireframe.main))

    def test_database_failure_keeps_the_list(self):
        evidence = self.evidence()
        def broken(xml):
            raise OSError('baza indisponibilă')
        with mock.patch.object(render_wireframe, 'progress') as progress:
            hidden = hide_hardware_connectors(evidence, b'<x/>', read_groups=broken)
        self.assertEqual(hidden, [])
        self.assertEqual(len([r for r in evidence['rows'] if r['section'] == 'hardware']), 7)
        self.assertIn('nu au putut fi citite', progress.call_args_list[0].args[0])


if __name__ == '__main__':
    unittest.main()
