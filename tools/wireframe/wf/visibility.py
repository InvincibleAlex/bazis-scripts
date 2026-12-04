"""Projected interval occlusion based exclusively on available native triangles."""
from collections import defaultdict
from time import perf_counter
import numpy as np

GRID = 28
XY_EPS = 1e-7  # mm, projected boundary roundoff guard
DEPTH_EPS = 1e-5  # mm, exclude same-surface coincidences from occlusion


def projected_hidden(lines, triangles, *, xy_eps=XY_EPS, depth_eps=DEPTH_EPS, timings=None):
    """Return strict hidden parameter intervals indexed by original edge."""
    if not triangles or not lines:
        return {}
    started=perf_counter()
    tri=np.asarray(triangles,dtype=float)
    segments=np.asarray(lines,dtype=float)
    # A triangle whose face projects to a line contributes no occluding area.
    a,b,c=tri[:,0],tri[:,1],tri[:,2]
    determinant=(b[:,0]-a[:,0])*(c[:,1]-a[:,1])-(b[:,1]-a[:,1])*(c[:,0]-a[:,0])
    conditioning=np.maximum(np.linalg.norm(b[:,:2]-a[:,:2],axis=1),
                             np.linalg.norm(c[:,:2]-a[:,:2],axis=1))
    tri=tri[np.abs(determinant)>xy_eps*conditioning]
    if not len(tri):
        return {}
    lower=tri[:,:,:2].min(axis=1)
    upper=tri[:,:,:2].max(axis=1)
    tile_origin=lower.min(axis=0)
    tile_size=np.maximum((upper.max(axis=0)-tile_origin)/GRID,xy_eps)
    bins=defaultdict(list)
    def tiles(low,high):
        first=np.floor((low-tile_origin)/tile_size).astype(int).clip(0,GRID-1)
        last=np.floor((high-tile_origin)/tile_size).astype(int).clip(0,GRID-1)
        return first,last
    first,last=tiles(lower-xy_eps,upper+xy_eps)
    for i,(lo,hi) in enumerate(zip(first,last)):
        for x in range(lo[0], hi[0]+1):
            for y in range(lo[1], hi[1]+1):
                bins[x,y].append(i)
    low=segments[:,:,:2].min(axis=1)
    high=segments[:,:,:2].max(axis=1)
    first,last=tiles(low,high)
    by_grid=defaultdict(list)
    outside=np.any((high<tile_origin)|(low>upper.max(axis=0)),axis=1)
    for i,(lo,hi) in enumerate(zip(first,last)):
        if outside[i]:
            continue
        for x in range(lo[0], hi[0]+1):
            for y in range(lo[1], hi[1]+1):
                if (x,y) in bins:
                    by_grid[x,y].append(i)

    if timings is not None:timings["pregatire_suprafete_s"]+=perf_counter()-started
    started=perf_counter()
    intervals=defaultdict(list)
    for tile,indexes in by_grid.items():
        faces=np.asarray(bins[tile])
        for start in range(0,len(indexes),max(1,100000//len(faces))):
            indexes_chunk=np.asarray(indexes[start:start+max(1,100000//len(faces))])
            ii,jj=np.nonzero(
                (low[indexes_chunk,0,None]<=upper[faces,0]+xy_eps)&
                (high[indexes_chunk,0,None]>=lower[faces,0]-xy_eps)&
                (low[indexes_chunk,1,None]<=upper[faces,1]+xy_eps)&
                (high[indexes_chunk,1,None]>=lower[faces,1]-xy_eps)&
                (segments[indexes_chunk,:,2].min(axis=1)[:,None]+depth_eps<tri[faces,:,2].max(axis=1)))
            e,f=indexes_chunk[ii],faces[jj]
            if not len(e):
                continue
            p,q=segments[e,0],segments[e,1]
            corners=tri[f]
            a,b,c=corners[:,0],corners[:,1],corners[:,2]
            x,y=b-a,c-a
            det=x[:,0]*y[:,1]-x[:,1]*y[:,0]
            def weights(point):
                v=point-a
                u=(v[:,0]*y[:,1]-v[:,1]*y[:,0])/det
                w=(x[:,0]*v[:,1]-x[:,1]*v[:,0])/det
                dz=a[:,2]+u*x[:,2]+w*y[:,2]-point[:,2]-depth_eps
                return np.array([u,w,1-u-w,dz])
            lo,hi=np.zeros(len(e)),np.ones(len(e))
            valid=np.ones(len(e),dtype=bool)
            for v,w in zip(weights(p),weights(q)):
                delta=w-v
                parallel=np.abs(delta)<1e-14
                valid &= (~parallel)|(v>=0)
                cut=np.divide(-v,delta,out=np.zeros_like(v),where=~parallel)
                lo=np.where((delta>0)&~parallel,np.maximum(lo,cut),lo)
                hi=np.where((delta<0)&~parallel,np.minimum(hi,cut),hi)
            for i,l,r in zip(e[valid&(hi>lo)],lo[valid&(hi>lo)],hi[valid&(hi>lo)]):
                intervals[int(i)].append((float(l),float(r)))
    if timings is not None:timings["intersectii_s"]+=perf_counter()-started
    return intervals


def partition(intervals, length, xy_eps=XY_EPS):
    """Merge overlapping evidence and preserve visible/hidden remainders."""
    epsilon=xy_eps/length
    union=[]
    for lo,hi in sorted(intervals):
        if hi-lo<=epsilon:
            continue
        if union and lo<=union[-1][1]+epsilon:
            union[-1]=(union[-1][0],max(hi,union[-1][1]))
        else:
            union.append((lo,hi))
    cursor=0
    for lo,hi in union:
        if lo-cursor>epsilon:
            yield cursor,lo,False
        yield lo,hi,True
        cursor=hi
    if 1-cursor>epsilon:
        yield cursor,1,False
