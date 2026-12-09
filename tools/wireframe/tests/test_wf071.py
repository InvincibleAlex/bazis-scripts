from hashlib import sha256
from io import BytesIO
import unittest

from PIL import Image
from wf.articles import apply_commercial_specification, catalog, hardware_title
from wf.editorial import raster_image
from wf.layout import sheet_boxes, content_top


class Wireframe071Tests(unittest.TestCase):
    def test_native_commercial_set_preserves_counts_and_unmatched_uid(self):
        evidence=dict(rows=[dict(section='hardware', code='C1',name='Component',uid='917')],
                      states={'hardware':'incomplete'})
        xml="""<Проект Версия="1.0"><Изделие><ТипОбъекта>Модель</ТипОбъекта>
        <Количество>1</Количество><СписокЭлементов><Узел><Количество>3</Количество>
        <СписокЭлементов><Позиция><Количество>4</Количество><ОсновнойМатериал>
        <Наименование>Complete kit</Наименование><Код>K1</Код><Класс>M3</Класс>
        <Производитель>Maker X</Производитель><ЕдИзм>set</ЕдИзм><Количество>2</Количество>
        </ОсновнойМатериал></Позиция></СписокЭлементов></Узел></СписокЭлементов></Изделие></Проект>""".encode()
        with self.assertRaises(ValueError):
            apply_commercial_specification(evidence,xml,'0'*64)
        contents=catalog(apply_commercial_specification(evidence,xml,sha256(xml).hexdigest()),None)
        self.assertEqual([r['code'] for r in contents['sections']['hardware']],['K1'])
        self.assertEqual(contents['sections']['hardware'][0]['quantities'],[{'value':'6','unit':'set'}])
        self.assertEqual(contents['commercial_reconciliation']['native_only'][0]['uids'],['917'])
        self.assertEqual(hardware_title(contents),'FERONERIE PREMIUM')

    def test_target_300_dpi_with_alpha_and_without_upsampling(self):
        original=BytesIO()
        Image.new('RGBA',(2400,1200),(50,80,30,70)).save(original,'PNG')
        asset,w,h=raster_image(original.getvalue(),25.4,25.4,False)
        self.assertEqual(asset.getSize(),(300,150))
        self.assertEqual((w,h),(25.4,12.7))
        asset.getRGBData()
        self.assertIsNotNone(asset._dataA)
        original=BytesIO()
        Image.new('RGB',(80,20)).save(original,'PNG')
        asset,w,h=raster_image(original.getvalue(),25.4,25.4,True)
        self.assertEqual(asset.getSize(),(20,20))

    def test_pages_reservation_no_footer(self):
        for sheet in ('01','02','03'):
            layout=sheet_boxes(sheet,lambda *_:4,{'bottom_mm':14})
            self.assertNotIn('footer',layout)
            self.assertLessEqual(max(b.top+b.height for b in layout.values()),283)
            # The identity line sits right under the brand header on every sheet.
            self.assertEqual(layout['identity'].top,content_top())
