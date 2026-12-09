import tempfile
from pathlib import Path
import unittest
from hashlib import sha256

import numpy as np
from PIL import Image

from test_wf02 import box,capture
from wf.capture import normalize
from wf.library_index import LibraryIndex
from wf.materiality import prepare,rasterize


class MaterialityTests(unittest.TestCase):
    def test_affine_uv_rotation_and_mirror(self):
        image=np.array([[[255,0,0,255],[0,255,0,255]],[[0,0,255,255],[255,255,0,255]]])
        original=((0,0,0),(8,0,0),(0,8,0))
        uv=np.array([[0,0],[1,0],[0,1]])
        basis=((1,0,0),(0,1,0))
        for matrix,points in ((np.eye(2),[(1,1),(5,1),(1,5)]),
                              (np.array([[-1,0],[0,1]]),[(6,1),(2,1),(6,5)]),
                              (np.array([[0,-1],[1,0]]),[(6,1),(6,5),(2,1)])):
            translation=[8 if min(matrix[i])<0 else 0 for i in range(2)]
            tri=tuple(tuple(matrix@p[:2]+translation)+(0,) for p in original)
            r=rasterize([tri],[('p',0,tri,uv,image)],basis,lambda p:p,(0,0,8,8),density=1)
            self.assertEqual([r.getpixel(p)[:3] for p in points],[(255,0,0),(0,255,0),(0,0,255)])

    def test_overlapping_depth_respects_faces_and_positive_normal(self):
        base=((0,0,0),(8,0,0),(0,8,0))
        front=((0,0,1),(4,0,1),(0,4,1))
        image=np.full((2,2,4),255,dtype=np.uint8)
        uv=np.array([[0,0],[1,0],[0,1]])
        r=rasterize([front,base],[('p',0,base,uv,image)],((1,0,0),(0,1,0)),
                    lambda p:p,(0,0,8,8),density=1)
        self.assertEqual(r.getpixel((1,1))[3],0)
        self.assertEqual(r.getpixel((5,1))[3],255)
        self.assertEqual(r.getpixel((7,7))[3],0)

    def test_native_triangles_alone_do_not_enable_fill_or_mask(self):
        data=capture([box(0,0,0,10,10,5)])
        data['objects'][1]['faces']=[[[0,0,0],[10,0,0],[0,10,0]]]
        _,geo=normalize(data)
        projected,fill,report=prepare(data,geo)
        self.assertFalse(fill)
        self.assertFalse(projected.faces)
        self.assertEqual(report['by_uid']['1']['triangles'],1)
        self.assertFalse(report['complete'])

    def test_independent_materials_per_face_and_explicit_opacity(self):
        data=capture([box(0,0,0,10,10,5)])
        data['objects'][1]['faces']=[[[0,0,0],[10,0,0],[0,10,0]],[[0,0,5],[10,0,5],[0,10,5]],
                                     [[0,0,5],[10,0,5],[10,5,8]]]
        _,geo=normalize(data)
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'lib'
            root.mkdir()
            entries=[]
            for i,c in enumerate(('red','green','blue')):
                path=root/(c+'.png')
                Image.new('RGB',(3,2),c).save(path)
                entries.append(dict(uid='1',triangle=i,face_status='verified',face_source='synthetic separate layer',
                    opacity='opaque' if i!=2 else 'transparent',opacity_source='synthetic',
                    uv=[[0,0],[1,0],[0,1]],uv_convention='normalized_top_left',
                    uv_source='fixture',orientation_source='fixture',scale_source='fixture',
                    material=dict(name=c,code=c,paths=[path.name],sha256=sha256(path.read_bytes()).hexdigest())))
            data['f02_surface_evidence']=entries
            idx=LibraryIndex(root,Path(tmp)/'cache.json')
            idx.update()
            visible,fill,report=prepare(data,geo,idx)
            self.assertEqual(len(visible.faces['id-1']),2)
            self.assertEqual(len(fill),2)
            self.assertNotEqual(fill[0][-1][0,0,0],fill[1][-1][0,0,0])
            self.assertEqual(report['by_uid']['1']['transparency'],'unsupported_or_unverified')
