"""Aligned first-angle orthographic projections of native model edges (X/Y/Z)."""
from export_performance import measured
import tempfile
from pathlib import Path
from pypdf import PdfReader, PdfWriter
from stroke_segments import StrokeSegments
from reportlab.pdfgen import canvas
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import black
from reportlab.lib.units import mm
from assembly_fonts import register_body_font
from export_dimensions import dimension, fmt


def view_layout(bounds, region,four=False):
    lo,hi=bounds
    width,height,depth=[hi[i]-lo[i] for i in range(3)]
    left,bottom,right,top=region
    # Room between views for the chains on every side and the titles above them.
    gap=28*mm; padding=15*mm
    scale=min((right-left-2*padding-gap*(2 if four else 1))/max(width+depth*(2 if four else 1),.001),
              (top-bottom-2*padding-gap-15)/max(height+depth,.001))
    if scale<=0: raise ValueError('Spațiu insuficient pentru proiecțiile modelului.')
    x=left+(right-left-(width+depth*(2 if four else 1))*scale-gap*(2 if four else 1))/2
    y=bottom+(top-bottom-(height+depth)*scale-gap)/2
    # First angle: right view to the left of front; top view below front.
    views=[(2,1,x,y+depth*scale+gap,'Vedere din dreapta'),
                  (0,1,x+depth*scale+gap,y+depth*scale+gap,'Vedere din față'),
                  (0,2,x+depth*scale+gap,y,'Vedere de sus')]
    if four:views.append((2,1,x+(depth+width)*scale+2*gap,y+depth*scale+gap,'Vedere din stânga'))
    return scale,views


def opaque_faces(panel):
    """Use native extruded outlines, keeping internal contour openings transparent."""
    from visibility import board_faces
    if panel.get('faces'):
        return [(face,[]) for face in panel['faces']]
    if not panel.get('native_contour') or not panel.get('frame'):
        return [(face,[]) for face in board_faces(panel,[0,0,0])]
    from dimension_sheets import contour_data
    loops=contour_data(panel);frame=panel['frame'];origin=frame['origin'];axes=frame['axes']
    z=panel.get('z_limits') or {};low=z.get('LowZ',0);high=z.get('HighZ',low+panel['thickness'])
    def world(p,z):return [origin[j]+p[0]*axes[0][j]+p[1]*axes[1][j]+z*axes[2][j] for j in range(3)]
    faces=[];holes=[loop for loop in loops if loop['interior']]
    for loop in loops:
        points=loop['points']
        if not loop['interior']:
            for level in (low,high):faces.append(([world(p,level) for p in points],[[world(p,level) for p in h['points']] for h in holes]))
        for a,b in zip(points,points[1:]):faces.append(([world(a,low),world(b,low),world(b,high),world(a,high)],[]))
    return faces


def detail_coordinates(panels,axis,lo,hi):
    """Contour/component boundaries form a straight manufacturing chain, not origin stairs."""
    values=[lo,hi]
    for p in panels:
        # Broad faces carry the outline, not the drill-mouth tessellation.
        for face,_ in opaque_faces(p):
            for point in face:
                value=point[axis]
                if lo-.01<=value<=hi+.01:values.append(value)
    from export_dimensions import dimension_positions
    return dimension_positions(values)


@measured('pozitii_cote_ortogonale')
def visible_dimension_chain(segments,axis,lo,hi,scale):
    # Prefer long visible boundaries, then fit labels on a single rail.
    candidates={}
    for a,b in segments:
        if abs(a[axis]-b[axis])>.01*scale:continue
        length=abs(a[1-axis]-b[1-axis])
        if length<8:continue
        value=round(lo+(a[axis]+b[axis])/2/scale,2)
        if lo<value<hi:candidates[value]=max(length,candidates.get(value,0))
    points=[lo,hi]
    def fits(a,b):
        return (b-a)*scale>=max(18,stringWidth(fmt(b-a),'Body',7)+8)
    for value in sorted(candidates,key=lambda value:(-candidates[value],value)):
        before=max(p for p in points if p<value)
        after=min(p for p in points if p>value)
        if fits(before,value) and fits(value,after):points.append(value)
    return sorted(points)


def tier_inputs(report,panels,profiles,module_name=None):
    """Tiers and measured box for the shared dimensions; hardware is never measured.

    A module page is one tier with all its boards; the model page uses the BAZIS tree
    (top-level assemblies as tiers, their modules as bodies)."""
    from tier_dimensions import tiers_from_tree,union
    def box(p):
        b=p['bounds'];return tuple(b['min']),tuple(b['max'])
    solids=[p for p in list(panels)+list(profiles)
            if not p.get('hidden') and p.get('bounds',{}).get('min') and p.get('bounds',{}).get('max')]
    body=union([box(p) for p in solids])
    tiers=[]
    if not module_name and report.get('nodes'):
        parents={n['id']:n.get('parent') for n in report['nodes']}
        names={n['id']:n.get('name') for n in report['nodes']}
        tiers=tiers_from_tree(parents,names,{p['id']:box(p) for p in solids if p.get('id') in parents})
    if not tiers and solids:
        tiers=[(module_name or 'Model',[(box(p),True) for p in solids])]
    return tiers,body


def draw_tier_dimensions(c,tiers,body,horizontal,vertical,title,lo,hi,x,y,scale):
    """Shared tier dimensions on one view; (x, y) is the view's lower-left corner, scale pt per mm."""
    from tier_dimensions import Plan,annotate
    # Same orientation as point() in write_model_views: looking from +X, +Z goes left; from above, +Z goes down.
    su=-1 if horizontal==2 and title!='Vedere din stânga' else 1
    sv=-1 if vertical==2 else 1
    u=tuple(su if k==horizontal else 0 for k in range(3))
    v=tuple(sv if k==vertical else 0 for k in range(3))
    u0,u1=sorted((su*lo[horizontal],su*hi[horizontal]))
    v0,v1=sorted((sv*lo[vertical],sv*hi[vertical]))
    if not tiers:
        return {'_top_pt':0}
    plan=Plan(tiers,(u,v),(u0,v0,u1,v1),body)
    report=annotate(c,plan,lambda p:(x+(p[0]-u0)*scale,y+(p[1]-v0)*scale),scale)
    report['_top_pt']=plan.extent('top')
    return report


@measured('vederi_ortogonale')
def write_model_views(report, output,module_name=None,subject=None):
    register_body_font()
    panels=report.get('panels',[])
    hardware=[p for p in report.get('hardware',[])
              if not p.get('source_hidden') and not p.get('approximate_components')]
    from export_assembly import profile_items
    profiles=profile_items(report)
    items=[p for p in panels+hardware+profiles
           if not p.get('hidden') and p.get('bounds',{}).get('min') and p.get('bounds',{}).get('max')]
    if not items: raise ValueError('Modelul nu conține geometrie pentru proiecții.')
    lo=[min(p['bounds']['min'][i] for p in items) for i in range(3)]
    hi=[max(p['bounds']['max'][i] for p in items) for i in range(3)]
    size=A4;region=(10*mm,10*mm,size[0]-10*mm,size[1]-10*mm)
    if report.get('_titleblock'):
        from titleblock import bindings,layout
        model=layout(report['_titleblock'],bindings(report));size=model['page_size'];region=model['bounds']
    left,bottom,right,top=region
    c=canvas.Canvas(str(output),pagesize=size)
    c.setFont('Body',11);c.drawString(left+4*mm,top-6*mm,('Vederi — '+module_name) if module_name else 'Secțiuni model')
    region=(left,bottom,right,top-12*mm)
    scale,views=view_layout((lo,hi),region,four=True)
    rw,rh=right-left,top-12*mm-bottom
    rotated_scale,rotated_views=view_layout((lo,hi),(0,0,rh,rw),four=True)
    # Orthographic drawings stay in the native world projection. Retain
    # the previous sampling and dimension-chain selection at its old scale,
    # then fit those same visible edges and dimension values upright.
    rotated=rotated_scale>scale
    sample_scale,sample_views=(rotated_scale,rotated_views) if rotated else (scale,views)
    trace=report.get('_paic09_findings')
    subject=subject or {'id':'project','name':'Secțiuni model','level':'project'}
    hardware_ids={id(p) for p in hardware}
    edges=[(id(p) in hardware_ids,False,edge) for p in items if p not in profiles for edge in p.get('edges',[])]
    if not edges and not profiles: raise ValueError('Lipsesc muchiile native ale modelului pentru proiecții.')
    from visibility import DepthMask
    tiers,body=tier_inputs(report,panels,profiles,module_name)
    faces=[face for p in report.get('panels',[]) if not p.get('hidden') for face in opaque_faces(p)]
    for (horizontal,vertical,x,y,title),(_,_,sx,sy,_) in zip(views,sample_views):
        w=(hi[horizontal]-lo[horizontal])*scale;h=(hi[vertical]-lo[vertical])*scale
        def point(p):
            u=p[horizontal]-lo[horizontal]
            v=p[vertical]-lo[vertical]
            # Looking from +X: positive Z goes to the left; looking down:
            # positive Z (front) goes towards the bottom of the top view.
            if horizontal==2 and title!='Vedere din stânga':u=hi[2]-p[2]
            if vertical==2:v=hi[2]-p[2]
            return sx+u*sample_scale,sy+v*sample_scale
        c.setStrokeColor(black);c.setLineWidth(.25)
        axis=({0,1,2}-{horizontal,vertical}).pop()
        sign=-1 if title=='Vedere din stânga' else 1
        sample_w=(hi[horizontal]-lo[horizontal])*sample_scale
        sample_h=(hi[vertical]-lo[vertical])*sample_scale
        mask=DepthMask((sx-2,sy-2,sample_w+4,sample_h+4),point,sample_scale,depth_function=lambda p:p[axis]*sign)
        for vertices,holes in faces:mask.polygon(vertices,holes)
        surface_mask=profile_board_mask=None
        profile_edges=[]
        if profiles:
            from profile_surfaces import ProfileMask
            depth_function=lambda p:p[axis]*sign
            surface_mask=ProfileMask(point,depth_function)
            profile_board_mask=ProfileMask(point,depth_function)
            for vertices,holes in faces:profile_board_mask.polygon(vertices,holes)
            profile_edges=[(True,True,edge) for profile in profiles for edge in surface_mask.add_profile(profile)]
        seen=set();visible_panel_edges=[]
        strokes=StrokeSegments()
        for is_hardware,is_profile,(a,b) in edges+profile_edges:
            # Pixel-sized depth slack on board outlines must not reveal recessed fittings.
            mask.tolerance=.05 if is_hardware else .6/max(sample_scale,1e-9)+.05
            edge_mask=profile_board_mask if is_profile else mask
            segments=edge_mask.segments(a,b)
            if surface_mask and surface_mask.faces:
                segments=[piece for aa,bb in segments for piece in surface_mask.segments(aa,bb)]
            for aa,bb in segments:
                aa,bb=point(aa),point(bb)
                key=tuple(sorted((tuple(round(v,3) for v in aa),tuple(round(v,3) for v in bb))))
                if key in seen or key[0]==key[1]:continue
                seen.add(key)
                if not is_hardware:
                    visible_panel_edges.append(([aa[0]-sx,aa[1]-sy],[bb[0]-sx,bb[1]-sy]))
                if rotated:
                    ratio=scale/sample_scale
                    aa=(x+(aa[0]-sx)*ratio,y+(aa[1]-sy)*ratio)
                    bb=(x+(bb[0]-sx)*ratio,y+(bb[1]-sy)*ratio)
                strokes.add(aa,bb,black,.25)
        strokes.draw(c)
        # Dimensions: the module shared with Export Wireframe F3 (tier_dimensions).
        dimensions=draw_tier_dimensions(c,tiers,body,horizontal,vertical,title,lo,hi,x,y,scale)
        top_space=dimensions.pop('_top_pt')
        c.setFillColor(black);c.setFont('Body',7)
        # The title stays above the chains drawn over the view.
        c.drawCentredString(x+w/2,y+h+max(9,top_space+4),title)
        tight=[]
        if trace is not None:
            normal=({0,1,2}-{horizontal,vertical}).pop()
            trace.append(dict(subject=subject,view=title,projection_from=('-' if sign<0 else '+')+'XYZ'[normal],
                              before_deg=90 if rotated else 0,after_deg=0,
                              scale_before_pt_per_mm=sample_scale,scale_after_pt_per_mm=scale,
                              dimensions=dimensions,tight_chain_values=tight))
    c.showPage();c.save()


def insert_model_views(report,output,plan):
    with tempfile.TemporaryDirectory(prefix='model-views-',dir=output.parent) as folder:
        sheet=Path(folder)/'views.pdf';write_model_views(report,sheet)
        original=PdfReader(output);writer=PdfWriter();writer.add_page(original.pages[0]);writer.append(sheet)
        for page in original.pages[1:]:writer.add_page(page)
        merged=Path(folder)/'merged.pdf'
        with merged.open('wb') as stream:writer.write(stream)
        merged.replace(output)
    apply_model_view_pages(plan)
    return 1


def apply_model_view_pages(plan):
    plan['cartus_contexts']={int(n)+(1 if int(n)>1 else 0):v for n,v in plan.get('cartus_contexts',{}).items()}
    plan['cartus_contexts'][2]={'_specification':True,'_orthographic_id':'project'}
    plan['module_page_ranges']={k:[a+(a>1),b+(b>1)] for k,(a,b) in plan.get('module_page_ranges',{}).items()}
