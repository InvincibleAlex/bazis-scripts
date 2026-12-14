"""F02 surface evidence and orthographic texture projection."""
from copy import copy
from hashlib import sha256
from io import BytesIO
from math import ceil
from pathlib import PureWindowsPath
from time import perf_counter

import numpy as np
from PIL import Image
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader

from wf.capture import cross, dot, vector


def prepare(payload, geometry, library=None):
    """Use explicit face evidence. Archived object materials are inventory only."""
    started=perf_counter()
    objects={str(o.get('uid')):o for o in payload['objects'] if o.get('uid') is not None}
    diagnostics={}
    for oid,role,_,_ in geometry:
        uid=geometry.uids[oid]
        obj=objects[uid]
        count=len(geometry.faces.get(oid,()))
        diagnostics[uid]=dict(role=role,geometry='native_edges',triangles=count,
            surfaces='present' if count else 'unavailable',
            material='face_assignment_unconfirmed',texture='unconfirmed',
            uv='unconfirmed',orientation='unconfirmed',scale='unconfirmed',
            transparency='unconfirmed',mapped_triangles=0,opaque_triangles=0)
    evidence=payload.get('f02_surface_evidence',[])
    working=copy(geometry)
    working.faces={}
    ids={uid:oid for oid,uid in geometry.uids.items()}
    filled=[]
    seen=set()
    opaque_keys=set()
    timings=dict(surface_preparation_s=perf_counter()-started,material_resolution_s=0.,texture_access_s=0.)
    assets={}
    for entry in evidence:
        started=perf_counter()
        uid=str(entry['uid'])
        if uid not in diagnostics:
            raise ValueError('F02: UID de suprafață în afara domeniului')
        oid=ids[uid]
        # Evidence refers to an exact index in the transferred source triangles.
        index=entry['triangle']
        raw=objects[uid].get('faces',[])
        if type(index) is not int or not 0<=index<len(raw) or (uid,index) in seen:
            raise ValueError('F02: referință de triunghi invalidă sau duplicată')
        tri=tuple(map(vector,raw[index]))
        if not any(cross(np.subtract(tri[1],tri[0]),np.subtract(tri[2],tri[0]))):
            raise ValueError('F02: suprafață degenerată')
        if entry.get('face_status')!='verified' or not entry.get('face_source'):
            raise ValueError('F02: identitatea feței nu este verificată')
        seen.add((uid,index))
        opacity=entry.get('opacity')
        if opacity=='opaque' and entry.get('opacity_source'):
            location=tuple(sorted(tri))
            if location in opaque_keys:
                raise ValueError('F02: fețe opace coincidente fără ordine demonstrată')
            opaque_keys.add(location)
            working.faces.setdefault(oid,[]).append(tri)
            diagnostics[uid]['opaque_triangles']+=1
            diagnostics[uid]['transparency']='opaque_faces_documented'
        timings['surface_preparation_s']+=perf_counter()-started
        if 'uv' not in entry:
            continue
        start=perf_counter()
        uv=np.asarray(entry['uv'],dtype=float)
        if (uv.shape!=(3,2) or not np.isfinite(uv).all() or entry.get('uv_convention')!='normalized_top_left'
                or not entry.get('uv_source') or not entry.get('orientation_source') or not entry.get('scale_source')):
            raise ValueError('F02: dovadă UV incompletă sau invalidă')
        material=entry['material']
        key=(material['name'],material['code'],tuple(material.get('paths',())),material['sha256'])
        if key not in assets:
            asset=(library.resolve('materials',key[0],key[1],key[2]) if library else {})
            timings['material_resolution_s']+=perf_counter()-start
            if asset.get('status')!='verified' or asset.get('sha256')!=key[3]:
                raise ValueError('F02: resursă vizuală incompatibilă cu dovada feței')
            start=perf_counter()
            with Image.open(BytesIO(asset['bytes'])) as img:
                pixels=np.asarray(img.convert('RGBA')).copy()
            assets[key]=(pixels,bool(np.all(pixels[:,:,3]==255)))
            timings['texture_access_s']+=perf_counter()-start
        pixels,asset_opaque=assets[key]
        if opacity!='opaque' or not entry.get('opacity_source') or not asset_opaque:
            diagnostics[uid]['transparency']='unsupported_or_unverified'
            if opacity=='opaque':
                raise ValueError('F02: transparența pixelilor contrazice opacitatea declarată')
            continue
        filled.append((uid,index,tri,uv,pixels))
        diagnostics[uid].update(material='face_assigned',texture='verified',uv='explicit',
                               orientation='documented',scale='documented')
        diagnostics[uid]['mapped_triangles']+=1
    # Documentary resources are reported even when historical faces lack mapping evidence.
    resources=[]
    if library:
        for row in payload.get('article_evidence',{}).get('rows',[]):
            if row.get('section')!='materials':
                continue
            identity=(row['name'],row.get('code',''),row.get('texture'))
            if any(r['identity']==identity for r in resources):
                continue
            start=perf_counter()
            asset=library.resolve('materials',identity[0],identity[1],{identity[2]} if identity[2] else [])
            timings['material_resolution_s']+=perf_counter()-start
            resources.append(dict(identity=identity,**{k:v for k,v in asset.items() if k!='bytes'}))
    return working, filled, dict(complete=False,by_uid=diagnostics,resources=resources,timings=timings)


def confirmed_unbanded_sides(appearance):
    """Native contour indices identify straight sides with confirmed band data."""
    butts=appearance.get('Butts',{})
    count=butts.get('count',{}).get('value')
    if type(count) is not int or count<0:
        return ()
    if count==0:
        return None
    items=butts.get('items',[])
    if count!=len(items):
        return ()
    banded=set()
    for item in items:
        index=item.get('fields',{}).get('ElemIndex',{}).get('value')
        if item.get('state')!='available' or type(index) is not int or index<0:
            return ()
        banded.add(index)
    return tuple(np.asarray(item['line_xy'],dtype=float)
                 for item in appearance.get('Contour',{}).get('items',[])
                 if item['index'] not in banded and 'line_xy' in item)


def unbanded_lateral_face(triangle, sides):
    normal=np.cross(triangle[1]-triangle[0],triangle[2]-triangle[0])
    if not sides and sides is not None or not np.linalg.norm(normal):
        return False
    if abs(normal[2])>1e-6*np.linalg.norm(normal):
        return False
    if sides is None:
        return True
    xy=triangle[:,:2]
    for start,end in sides:
        direction=end-start
        length=np.linalg.norm(direction)
        if length<=0:
            continue
        offset=xy-start
        along=offset @ (direction/length)
        perpendicular=offset @ (np.array([-direction[1],direction[0]])/length)
        if np.all(np.abs(perpendicular)<=0.01) and np.all((along>=-0.01)&(along<=length+0.01)):
            return True
    return False


def prepare_native(payload, geometry, texture_root):
    """Build the test materiality sheet from captured native triangle lists."""
    from wf.articles import visual

    def value(fields, key, default=None):
        prop=fields.get(key,{})
        return prop.get('value',default) if prop.get('state')=='available' else default

    def rotate_uv(uv, angle):
        cosine,sine=np.cos(angle),np.sin(angle)
        return uv@np.array([[cosine,sine],[-sine,cosine]])

    def planar_uv(triangle, fields, panel_angle, group_bounds):
        normal=np.abs(np.cross(triangle[1]-triangle[0],triangle[2]-triangle[0]))
        axis=int(np.argmax(normal))
        axes=[i for i in range(3) if i!=axis]
        uv=triangle[:,axes]
        if group_bounds is not None:
            low,high=group_bounds
            span=high[axes]-low[axes]
            if np.any(span<=0):
                return None
            normalized=(uv-low[axes])/span
            return rotate_uv(normalized-.5,panel_angle)+.5
        pitch=[value(fields,key,1000) for key in ('TexSX','TexSY')]
        if any(not isinstance(n,(int,float)) or not np.isfinite(n) or n<=0 for n in pitch):
            return None
        angle=np.radians(value(fields,'Angle',0))+panel_angle
        uv=rotate_uv(uv,angle)
        return (uv+np.array([value(fields,'TexDX',0),value(fields,'TexDY',0)]))/pitch

    started=perf_counter()
    objects={str(o['uid']):o for o in payload['objects'] if o.get('uid') is not None}
    working=copy(geometry)
    working.faces={}
    filled=[]
    diagnostics={}
    images={}
    def load_texture(path, fallback):
        if path not in images:
            asset=visual(texture_root,{path})
            images[path]=None
            if asset['status']=='verified':
                with Image.open(BytesIO(asset['bytes'])) as image:
                    images[path]=np.array(image.convert('RGBA'))
        pixels=images[path]
        return fallback if pixels is None else pixels

    for oid,role,_,_ in geometry:
        uid=geometry.uids.get(oid)
        obj=objects.get(uid,{})
        mesh=obj.get('surface_mesh',{})
        appearance=obj.get('appearance',{})
        obj_fields=appearance.get('object',{})
        panel_mat=appearance.get('material',{}).get('fields',{})
        orientation=value(obj_fields,'TextureOrientation')
        panel_angle=value(obj_fields,'TextureAngle')
        if role!='panel':
            panel_angle=0
        elif not isinstance(panel_angle,(int,float)) or not np.isfinite(panel_angle):
            panel_angle=np.pi/2 if orientation==1 else 0
        faces=obj.get('faces',[])
        local=mesh.get('local_triangles',[])
        attributes=mesh.get('triangle_attributes',[])
        sides=confirmed_unbanded_sides(appearance) if role=='panel' else ()
        modes=dict(unbanded_detected=0,native_uv=0,planar_uv=0,stretch_uv=0,color=0,neutral_gray=0)
        diagnostics[uid or oid]=dict(role=role,mapping=modes,native_triangles=len(faces))
        if mesh.get('reason') or len(local)!=len(faces):
            continue
        for group in mesh.get('groups',[]):
            mat=group.get('material',{}).get('fields',{})
            if not mat or not any(value(mat,key) is not None for key in ('Path','PathAbsolute','DiffuseColor')):
                mat=panel_mat
            path=value(mat,'Path') or value(mat,'PathAbsolute')
            catalog_photo = (
                role == 'profile' and isinstance(path, str)
                and any(part.casefold() == 'texturi feronerie' for part in PureWindowsPath(path).parts[:-1])
            )
            use_texture = bool(path and not catalog_photo and not value(mat, 'ColorUse', False))

            def valid_color(color):
                return type(color) is int and 0 <= color <= 0xFFFFFF

            color = value(mat, 'DiffuseColor') if catalog_photo or value(mat, 'ColorUse') is True else None
            if not valid_color(color):
                color = (value(panel_mat, 'DiffuseColor')
                         if catalog_photo or value(panel_mat, 'ColorUse') is True else None)
            if not valid_color(color):
                color=value(obj_fields,'Color')
            solid_mode='color' if valid_color(color) else 'neutral_gray'
            if solid_mode=='neutral_gray':
                color=0xC8C8C8
            solid=np.array([[[color&255,(color>>8)&255,(color>>16)&255,255]]],dtype=np.uint8)
            start,end=group['start'],group['start']+group['count']
            group_bounds=None
            if use_texture and value(mat,'Stretch') is True and end>start:
                points=np.asarray(local[start:end]).reshape(-1,3)
                group_bounds=(points.min(axis=0),points.max(axis=0))
            for i in range(start,end):
                tri=tuple(map(vector,faces[i]))
                if not any(cross(np.subtract(tri[1],tri[0]),np.subtract(tri[2],tri[0]))):
                    continue
                if unbanded_lateral_face(np.asarray(local[i],dtype=float),sides):
                    modes['unbanded_detected']+=1
                uv=None
                mode=solid_mode
                if use_texture:
                    attr=attributes[i] if i<len(attributes) else {}
                    native=[value(attr,'TexCoord'+str(k)) for k in (1,2,3)]
                    pitch=[value(mat,'TexSX',1000),value(mat,'TexSY',1000)]
                    if group_bounds is None and all(isinstance(point,list) and len(point)==2 for point in native):
                        candidate=np.array(native,dtype=float)
                        if (np.isfinite(candidate).all() and np.linalg.matrix_rank(candidate[1:]-candidate[0])==2
                                and all(np.isfinite(p) and p>0 for p in pitch)):
                            # BAZIS exposes these coordinates in model units (mm).
                            uv=rotate_uv(candidate,panel_angle)/pitch
                            mode='native_uv'
                    if uv is None:
                        uv=planar_uv(np.array(local[i]),mat,panel_angle,group_bounds)
                        if uv is not None and np.isfinite(uv).all():
                            mode='stretch_uv' if group_bounds is not None else 'planar_uv'
                        else:
                            uv=None
                working.faces.setdefault(oid,[]).append(tri)
                pixels=(lambda path=path, solid=solid: load_texture(path,solid)) if uv is not None else solid
                filled.append((uid,i,tri,uv if uv is not None else np.zeros((3,2)),pixels))
                modes[mode]+=1
    return working,filled,dict(mode='native_geometry',camera_reference='F01',
        by_uid=diagnostics,timings=dict(surface_preparation_s=perf_counter()-started))


def rasterize(opaque, filled, basis, to_page, bounds, density=6, timing=None):
    """Affine interpolation of explicit UVs, with opaque depth retained per pixel."""
    u,v=basis
    normal=cross(u,v)
    left,top,right,bottom=bounds
    w=max(1,ceil((right-left)*density))
    h=max(1,ceil((bottom-top)*density))
    depths=np.full((h,w),-np.inf)
    ink=np.zeros((h,w,4),dtype=np.uint8)
    textures={tri:(uv,pixels) for _,_,tri,uv,pixels in filled}
    started=perf_counter()
    owners=np.full((h,w),-1,dtype=np.int32)
    projected_faces={}
    for index,tri in enumerate(opaque):
        projected=[to_page((dot(p,u),dot(p,v))) for p in tri]
        xy=np.array([((x-left)*density,(y-top)*density) for x,y in projected])
        x0,y0=np.maximum(0,np.floor(xy.min(axis=0)).astype(int))
        x1,y1=np.minimum((w,h),np.ceil(xy.max(axis=0)).astype(int))
        if x1<=x0 or y1<=y0:
            continue
        a,b,c=xy
        ab,ac=b-a,c-a
        det=ab[0]*ac[1]-ab[1]*ac[0]
        if det==0:
            continue
        gy,gx=np.ogrid[y0:y1,x0:x1]
        dx,dy=gx+.5-a[0],gy+.5-a[1]
        s=(dx*ac[1]-dy*ac[0])/det
        t=(ab[0]*dy-ab[1]*dx)/det
        z0,z1,z2=(dot(p,normal) for p in tri)
        depth=z0+s*(z1-z0)+t*(z2-z0)
        current=depths[y0:y1,x0:x1]
        accept=(s>=0)&(t>=0)&(s+t<=1)&(depth>current)
        current[accept]=depth[accept]
        if accept.any():
            owners[y0:y1,x0:x1][accept]=index
            if tri in textures:
                projected_faces[index]=(tri,x0,y0,x1,y1,a,ab,ac,det)
    visible=set(np.unique(owners))
    visible.discard(-1)
    visibility_s=perf_counter()-started
    started=perf_counter()
    loaded=0
    for index in visible:
        face=projected_faces.get(index)
        if face is None:
            continue
        tri,x0,y0,x1,y1,a,ab,ac,det=face
        ys,xs=np.nonzero(owners[y0:y1,x0:x1]==index)
        dx,dy=xs+x0+.5-a[0],ys+y0+.5-a[1]
        s=(dx*ac[1]-dy*ac[0])/det
        t=(ab[0]*dy-ab[1]*dx)/det
        uv,pixels=textures[tri]
        if callable(pixels):
            pixels=pixels()
            loaded+=pixels.shape[:2]!=(1,1)
        mapped=s[:,None]*(uv[1]-uv[0])+t[:,None]*(uv[2]-uv[0])+uv[0]
        rows,cols=pixels.shape[:2]
        uv_pixels=(mapped%1*np.array([cols,rows])).astype(int)
        ink[ys+y0,xs+x0]=pixels[uv_pixels[:,1],uv_pixels[:,0]]
    if timing is not None:
        timing.update(pixel_visibility_s=visibility_s,uv_mapping_s=perf_counter()-started,
                      visible_triangles=len(visible),
                      visible_textured_triangles=loaded,
                      triangles_without_visible_pixels=len(textures)-len(visible.intersection(projected_faces)))
    return Image.fromarray(ink)


def texture_layer(c, prepared, basis, to_page, bounds, py):
    working,filled,report=prepared
    start=perf_counter()
    if filled:
        left,top,right,bottom=bounds
        raster=rasterize((tri for rows in working.faces.values() for tri in rows),
                         filled,basis,to_page,bounds,timing=report["timings"])
        calculated=perf_counter()
        # Align the top pixel grid and clip any fractional terminal pixel.
        c.saveState()
        clip=c.beginPath()
        clip.rect(left*mm,py(bottom),(right-left)*mm,(bottom-top)*mm)
        c.clipPath(clip,stroke=0)
        c.drawImage(ImageReader(raster),left*mm,py(top+raster.height/6),
                    width=raster.width/6*mm,height=raster.height/6*mm,mask='auto')
        c.restoreState()
    else:
        calculated=perf_counter()
    report['timings'].setdefault('pixel_visibility_s',0.)
    report['timings'].setdefault('uv_mapping_s',0.)
    report['timings']['raster_total_s']=calculated-start
    report['timings']['pdf_texture_placement_s']=perf_counter()-calculated
