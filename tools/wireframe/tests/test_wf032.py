import math
import unittest

from wf.capture import frame_info, require, vector
from wf.surface import validate_surface


def specimen():
    local=[[[0,0,0],[1,0,0],[0,1,0]]]
    frame={'origin':[10,20,30],'axes':[[-1,0,0],[0,1,0],[0,0,1]]}
    attrs={k:{'state':'absent'} for k in ('Normal','Normal1','Normal2','Normal3','TexCoord1','TexCoord2','TexCoord3')}
    return {'surface_status':'native','frame':frame,'surface_mesh':{
        'grouping':'native_triangle_list','local_space':'object_local','global_space':'global',
        'groups':[{'list_index':0,'start':0,'count':1}],'local_triangles':local,'triangle_attributes':[attrs]}}, [
        [[10,20,30],[9,20,30],[10,21,30]]]


def check(obj,faces):
    return validate_surface(obj,faces,'synthetic',frame_info,vector,require)


class SurfaceTests(unittest.TestCase):
    def test_mirrored_frame(self):
        obj,faces=specimen()
        result=check(obj,faces)
        self.assertEqual(result['determinant'],-1)
        self.assertEqual(result['outward_normals'],'unverified')

    def test_rotated_frame(self):
        obj,_=specimen()
        angle=math.radians(37)
        a,b=math.cos(angle),math.sin(angle)
        obj['frame']['axes']=[[a,b,0],[-b,a,0],[0,0,1]]
        self.assertGreater(check(obj,[[[10,20,30],[10+a,20+b,30],[10-b,20+a,30]]])['determinant'],0)

    def test_bad_group_index(self):
        obj,faces=specimen()
        obj['surface_mesh']['groups'][0]['start']=1
        with self.assertRaisesRegex(ValueError,'Interval'):
            check(obj,faces)

    def test_bad_transform_is_reported_and_nonfinite_rejected(self):
        obj,faces=specimen()
        faces[0][1][0]=11
        report=check(obj,faces)
        self.assertEqual(report['local_transform_mismatch'],{'count':1,'first':[0]})
        faces[0][1][0]=float('nan')
        with self.assertRaises(ValueError):
            check(obj,faces)

    def test_absent_and_empty_have_no_triangles(self):
        for status in ('absent','empty','inaccessible','invalid','limited'):
            obj,_=specimen()
            obj['surface_status']=status
            obj['surface_mesh'].update(groups=[],local_triangles=[],triangle_attributes=[])
            self.assertEqual(check(obj,[])['group_count'],0)

    def test_degenerate_surface_does_not_occlude(self):
        from test_wf02 import box,capture
        from wf.capture import normalize
        obj,faces=specimen()
        obj['surface_mesh']['local_triangles'][0][2]=[2,0,0]
        faces[0][2]=[8,20,30]
        data=capture([box(0,0,0,5,5,5)])
        data['source']['surface_contract']='paic.wireframe.surface/1'
        data['objects'][1].update(obj,faces=faces,appearance={})
        _, geometry=normalize(data)
        self.assertEqual(geometry.mesh_diagnostics['1']['degenerate_triangles'],1)
        self.assertEqual(geometry.mesh_diagnostics['1']['surface_status'],'invalid')
        self.assertFalse(geometry.faces)

    def test_marked_capture_requires_surface_and_appearance(self):
        from test_wf02 import box,capture
        from wf.capture import normalize
        data=capture([box(0,0,0,5,5,5)])
        data['source']['surface_contract']='paic.wireframe.surface/1'
        with self.assertRaisesRegex(ValueError,'incomplet'):
            normalize(data)
