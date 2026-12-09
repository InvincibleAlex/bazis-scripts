from math import isclose
import unittest

from wf.capture import normalize
from wf.layout import Box,fit,fit_orthogonal,sheet_boxes
from wf.projection import project,views,unite_axis_overlaps,REFERENCE_SLOPES
from wf.visibility import partition,projected_hidden
from test_wf02 import box,capture


class VisibilityTests(unittest.TestCase):
    def test_partial_occlusion_with_strict_depth(self):
        triangle=((0,-3,1),(10,-3,1),(5,10,1))
        line=((-2,0,0),(12,0,0))
        hidden=projected_hidden([line],[triangle])
        parts=list(partition(hidden[0],14))
        self.assertEqual([p[2] for p in parts],[False,True,False])
        self.assertGreater(parts[1][0],0)
        self.assertLess(parts[1][1],1)
        self.assertFalse(projected_hidden([((-2,0,1),(12,0,1))],[triangle]))
        self.assertFalse(projected_hidden([((-2,0,2),(12,0,2))],[triangle]))

    def test_depth_crossing_inside_triangle(self):
        face=((0,0,0),(9,0,0),(0,9,0))
        edge=((1,1,-1),(3,1,1))
        intervals=projected_hidden([edge],[face])
        lo,hi=intervals[0][0]
        self.assertEqual(lo,0)
        self.assertAlmostEqual(hi,.5,places=4)

    def test_transparent_output_keeps_hidden_and_partial_uid(self):
        src=capture([[[[-2,0,0],[12,0,0]]]])
        occluder=src['objects'][1].copy()
        occluder.update(id='face',uid='9',edges=[[[0,-3,1],[10,-3,1]]],
                        faces=[[[0,-3,1],[10,-3,1],[5,10,1]]])
        src['objects'].append(occluder)
        _,objects=normalize(src)
        _,ledger=project(objects,views()['front'])
        self.assertEqual(ledger.diagnostic['partial_edges'],1)
        self.assertEqual(ledger.diagnostic['object_stats']['1']['partial'],1)
        self.assertTrue(set(ledger)-ledger.visible)
        self.assertTrue(ledger.visible)
        self.assertTrue(any(main for main in ledger.values()))
        self.assertTrue(any(not main for main in ledger.values()))

    def test_collinear_overlap_preserves_endpoints_and_best_style(self):
        a=((0.,2.),(8.,2.))
        b=((3.,2.),(9.,2.))
        got,count=unite_axis_overlaps({a:0,b:2})
        self.assertEqual(got,{((0.,2.),(3.,2.)):0,((3.,2.),(8.,2.)):2,((8.,2.),(9.,2.)):2})
        self.assertEqual(count,1)

    def test_camera_checks_two_slopes_and_vertical_axis(self):
        u,v=views()['iso']
        for i,wanted in zip((0,2),REFERENCE_SLOPES):
            self.assertAlmostEqual(abs(v[i]/u[i]),wanted)
        self.assertEqual(u[1],0)
        self.assertGreater(v[1],0)
        self.assertAlmostEqual(sum(a*b for a,b in zip(u,v)),0)

    def test_scale_improves_deep_top_and_preserves_footprint(self):
        boxes=sheet_boxes('03',lambda *_:4)
        dims={'front':(0,0,2000,900),'top':(0,0,2000,2500),
              'left':(0,0,2500,900),'right':(0,0,2500,900)}
        better=fit_orthogonal(boxes,dims)
        def inner(outer):
            return {k:Box(b.x+13,b.top+4,b.width-24,b.height-14) for k,b in outer.items() if k in dims}
        self.assertGreater(fit(inner(better),dims),fit(inner(boxes),dims))
        self.assertEqual(better['left'].top,better['right'].top)
        self.assertLess(better['front'].top,better['top'].top)
        self.assertTrue(isclose(better['left'].top+better['left'].height,boxes['left'].top+boxes['left'].height))

    def test_distant_unmasked_structural_edge_still_principal(self):
        src=capture([box(0,0,0,8,6,4),box(12,0,-30,8,8,4)])
        src['objects'][1]['faces']=[[[0,0,4],[8,0,4],[8,6,4]]]
        _,objects=normalize(src)
        _,lines=project(objects,views()['front'])
        self.assertTrue(lines[((12.0,0.0),(20.0,0.0))])

    def test_concave_native_face_keeps_notch_unmasked(self):
        triangles=[((0,0,2),(7,0,2),(7,2,2)),((0,0,2),(7,2,2),(0,2,2)),
                   ((0,2,2),(2,2,2),(2,6,2)),((0,2,2),(2,6,2),(0,6,2))]
        edges=[((-1,4,0),(8,4,0)),((3,4,0),(6,4,0))]
        masked=projected_hidden(edges,triangles)
        parts=list(partition(masked[0],9))
        self.assertEqual([p[2] for p in parts],[False,True,False])
        self.assertNotIn(1,masked)

    def test_layer_nearer_than_same_surface_occludes(self):
        native_faces=[((0,0,3),(8,0,3),(0,8,3)),((0,0,5),(8,0,5),(0,8,5))]
        edges=[((1,1,3),(2,1,3)),((1,1,5),(2,1,5))]
        result=projected_hidden(edges,native_faces)
        self.assertEqual(list(partition(result[0],1)),[(0,1,True)])
        self.assertNotIn(1,result)

    def test_diagonal_partial_overlap_preserves_contributors_and_interval(self):
        from wf.projection import unite_overlaps
        a=((0,0),(8,8))
        b=((2,2),(10,10))
        result,removed,trace=unite_overlaps({a:0,b:3},{a:['A'],b:['B']})
        self.assertEqual(result,{((0,0),(2,2)):0,((2,2),(8,8)):3,((8,8),(10,10)):3})
        self.assertEqual(removed,1)
        self.assertEqual(trace[((2,2),(8,8))],['A','B'])

    def test_layout_reserves_can_increase_independently(self):
        from wf.layout import annotation_slot
        region=Box(10,40,100,80)
        self.assertEqual(annotation_slot(region,(15,3,7,16)),Box(25,43,78,61))
        with self.assertRaises(ValueError):annotation_slot(region,(51,0,51,0))

    def test_a_trace_indexes_original_segment_after_degeneracy(self):
        src=capture([[[[0,0,0],[0,0,0]],[[1,1,0],[5,5,0]]]])
        src['objects'][1]['edge_refs']=[[4,0,1],[7,5,6]]
        _,objs=normalize(src)
        trace=[]
        _,result=project(objs,views()['front'],lambda *x:trace.append(x))
        self.assertEqual(len(result),1)
        self.assertEqual(trace[0][2][0][:2],('1',[7,5,6]))
        self.assertEqual(objs.mesh_diagnostics['1']['degenerate_edges'],1)

    def test_coplanar_crossing_does_not_invent_intersection_topology(self):
        src=capture([[[[0,0,1],[6,6,1]],[[0,6,1],[6,0,1]]]])
        _,objs=normalize(src)
        _,result=project(objs,views()['front'])
        self.assertEqual(len(result),2)
        self.assertEqual(result.diagnostic['redundant_collinear_interval_contributions'],0)

    def test_synthetic_L_U_and_arbitrary_rotated_dense_geometry(self):
        from math import sin,cos
        L=[box(0,0,0,80,40,15),box(0,0,15,15,40,60)]
        U=L+[box(65,0,15,15,40,60)]
        tall=[box(0,0,0,40,200,25)]
        compact=[box(0,0,0,40,40,40)]
        curved=[[[x,10*sin(x/6),10*cos(x/6)],[x+1,10*sin((x+1)/6),10*cos((x+1)/6)]]
                for x in range(60)]
        angle=.621
        def rotated(p):
            x,y,z=p
            return [100+cos(angle)*x+sin(angle)*z,y+22,300+sin(angle)*x-cos(angle)*z]
        dense=[box(i*7,0,j*9,14,20,16) for i in range(13) for j in range(8)]
        mirror=[[[rotated(p) for p in edge] for edge in part] for part in dense]
        for fixture in ([box(0,0,0,150,30,20)], L,U,tall,compact,[curved],mirror):
            _,obj=normalize(capture(fixture))
            for name,basis in views().items():
                b,ledger=project(obj,basis)
                self.assertTrue(ledger)
                self.assertGreater(b[2]-b[0]+b[3]-b[1],0)
                self.assertEqual(ledger.diagnostic['visibility_coverage'],'partial')
