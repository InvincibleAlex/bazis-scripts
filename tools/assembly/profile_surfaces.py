"""Native tessellation for profile visibility and geometric silhouettes."""
from collections import defaultdict
from math import isfinite
from functools import lru_cache
import numpy as np
from export_performance import measured
from visibility import VectorDepthMask, _endpoint_projection, depth


def vertex_key(point):
    # Match tessellation vertices and native edge endpoints without moving them.
    return tuple(round(value,8) for value in point)


def edge_key(a,b):
    return tuple(sorted((vertex_key(a),vertex_key(b))))


def prepare_surface(faces):
    vertices,index,triangles,adjacency=[],{},[],defaultdict(list)
    for face in faces:
        if len(face)!=3 or any(len(point)!=3 or not all(isfinite(x) for x in point) for point in face):
            return None
        ids=[]
        for p in face:
            key=vertex_key(p)
            if key not in index:
                index[key]=len(vertices)
                vertices.append(p)
            ids.append(index[key])
        if len(set(ids))!=3:
            return None
        a,b,c=ids
        for u,v in ((a,b),(b,c),(c,a)):
            adjacency[min(u,v),max(u,v)].append((len(triangles),u<v))
        triangles.append(ids)
    if not triangles or any(len(neighbors)!=2 or neighbors[0][1]==neighbors[1][1]
                            for neighbors in adjacency.values()):
        return None
    links=[(u,v,neighbors[0][0],neighbors[1][0]) for (u,v),neighbors in adjacency.items()]
    return dict(vertices=vertices,triangles=triangles,adjacency=links)


class ProfileMask(VectorDepthMask):
    """Vector depth clipping over native triangles, indexed in screen space."""
    _CELL_SIZE=8

    def __init__(self,point,depth_function=depth):
        super().__init__(point)
        self._project=_endpoint_projection(point,depth_function)
        self._far_depth={}
        self._depth_limit=-float('inf')
        self._indexed_count=-1
        self._surface_bounds=None
        self._tile_faces=lru_cache(maxsize=2048)(self._faces_in_tiles)

    def _faces_in_tiles(self,left,bottom,right,top):
        if (right-left+1)*(top-bottom+1)>self._MAX_CELLS:
            return self._all_face_ids
        ids=set(self._wide_faces)
        for ix in range(left,right+1):
            for iy in range(bottom,top+1):
                ids.update(self._bins.get((ix,iy),()))
        return np.array(sorted(ids),dtype=np.intp)

    def _candidates(self,bounds):
        if self._indexed_count!=len(self.faces):
            self._tile_faces.cache_clear()
            self._indexed_count=len(self.faces)
            self._surface_bounds=np.array([(*face[0],self._far_depth.get(i,float('inf')))
                                           for i,face in enumerate(self.faces)])
            self._all_face_ids=np.arange(len(self.faces),dtype=np.intp)
            if self.faces:
                left,bottom=self._surface_bounds[:,:2].min(axis=0)
                right,top,high=self._surface_bounds[:,2:].max(axis=0)
                self._extent=left,bottom,right,top,high
        if not self.faces:
            return ()
        x0,y0,x1,y1=bounds
        a,b,c,d,z=self._extent
        if x1<a or x0>c or y1<b or y0>d or z<self._depth_limit:
            return ()
        ids=self._tile_faces(*self._bounds_cells(bounds))
        # Use the bulk filter for populated tiles to amortize NumPy setup.
        if len(ids)>32:
            lo_x,lo_y,hi_x,hi_y,high=self._surface_bounds[ids].T
            ids=ids[(hi_x>=x0)&(lo_x<=x1)&(hi_y>=y0)&(lo_y<=y1)&(high>=self._depth_limit)]
            return (self.faces[i] for i in ids.tolist())
        return (self.faces[i] for i in ids.tolist()
                if self._far_depth.get(i,float('inf'))>=self._depth_limit)

    @measured('vizibilitate_profile_suprafete')
    def add_profile(self,profile):
        edges=profile['edges']
        mesh=profile.get('surface')
        if mesh is None:
            return edges
        vertices=mesh['vertices']
        screen=[self._project(tuple(p)) for p in vertices]
        sides=[]
        for a,b,c in mesh['triangles']:
            x,y,z=screen[a]
            u,v,w=screen[b]
            s,t,q=screen[c]
            dx,dy,dz=u-x,v-y,w-z
            ex,ey,ez=s-x,t-y,q-z
            det=dx*ey-ex*dy
            sides.append(0 if abs(det)<1e-10 else (1 if det>0 else -1))
            if not sides[-1]:
                continue
            bounds=(min(x,u,s),min(y,v,t),max(x,u,s),max(y,v,t))
            lines=[(x,y,dx,dy),(u,v,s-u,t-v),(s,t,-ex,-ey)]
            self._insert_triangle(bounds,[[(x,y),(u,v),(s,t)]],lines,x,y,z,
                                  (dz*ey-ez*dy)/det,(dx*ez-ex*dz)/det,max(z,w,q))
        seen={edge_key(a,b) for a,b in edges}
        silhouette=[]
        for u,v,left,right in mesh['adjacency']:
            if sides[left]==sides[right]:
                continue
            a,b=vertices[u],vertices[v]
            key=edge_key(a,b)
            if key not in seen:
                seen.add(key)
                silhouette.append([a,b])
        return edges+silhouette

    def _insert_triangle(self,bounds,loops,edges,x,y,z,sx,sy,max_depth):
        index=len(self.faces)
        self.faces.append((bounds,loops,edges,x,y,z,sx,sy))
        # A face wholly behind the nearer depth interval cannot occlude.
        # Pad only this conservative filter, leaving exact clipping unchanged.
        self._far_depth[index]=max_depth+1e-7*max(1,abs(max_depth))
        left,bottom,right,top=self._bounds_cells(bounds)
        if (right-left+1)*(top-bottom+1)>self._MAX_CELLS:
            self._wide_faces.append(index)
            return
        for ix in range(left,right+1):
            for iy in range(bottom,top+1):
                self._bins.setdefault((ix,iy),[]).append(index)

    @measured('vizibilitate_profile_segmente')
    def segments(self,a,b):
        self._depth_limit=min(self._project(tuple(a))[2],self._project(tuple(b))[2])
        return super().segments(a,b)
