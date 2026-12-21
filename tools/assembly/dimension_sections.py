"""Dimensioned local A-A sections from verified native straight groove footprints."""
import math
from reportlab.lib.colors import HexColor
from export_dimensions import dimension,fmt
from dimension_annotations import AnnotationLayout

INK=HexColor('#172b3a');MILL=HexColor('#b15d12')
DETAIL_WIDTH=174;DETAIL_HEIGHT=100;DETAIL_GAP=12;SECTIONS_PER_PAGE=3

def section_label(index):
    result=''
    while True:
        result=chr(65+index%26)+result;index=index//26-1
        if index<0:return result

def cross_section(panel,cut,loops,fraction=.5):
    if not cut.get('verified_rectangle') or cut.get('through') or cut.get('face') not in ('Zmin','Zmax'):return None
    width=cut['width'];depth=cut['profile_depth'];thickness=panel['thickness']
    if width<=0 or depth<=0 or depth>thickness:return None
    corners=cut['corners']
    origin=[(corners[0][i]+corners[3][i])/2+fraction*((corners[1][i]+corners[2][i]-corners[0][i]-corners[3][i])/2) for i in range(2)]
    normal=[(corners[3][i]-corners[0][i])/width for i in range(2)]
    intersections=[]
    def cross(a,b):return a[0]*b[1]-a[1]*b[0]
    for loop in loops:
        for a,b in zip(loop['points'],loop['points'][1:]):
            v=[b[i]-a[i] for i in range(2)];delta=[a[i]-origin[i] for i in range(2)];den=cross(normal,v)
            if abs(den)<1e-9:continue
            t=cross(delta,v)/den;along=cross(delta,normal)/den
            if -.000001<=along<=1.000001:intersections.append(t)
    values=[]
    for t in sorted(intersections):
        if not values or t-values[-1]>.00001:values.append(t)
    # Native closed contour crossings delimit actual material intervals.
    interval=next(((a,b) for a,b in zip(values[::2],values[1::2]) if a<=-width/2+.001 and b>=width/2-.001),None)
    if interval is None:return None
    margin=max(8,width*.8)
    left=max(interval[0],-width/2-margin);right=min(interval[1],width/2+margin)
    return {'origin':origin,'normal':normal,'width':width,'depth':depth,'thickness':thickness,'face':cut['face'],
            'left':left,'right':right,'cropped_left':left>interval[0]+.001,'cropped_right':right<interval[1]-.001}

def draw_section_mark(c,cut,convert,project,panel=None,loops=None):
    section=cut.get('section_detail')
    if not section or cut.get('section_label') not in getattr(c,'section_labels_on_page',{cut.get('section_label')}):return
    layout=c.annotation_layout;c.saveState();c.setFont('Body',7)
    corners=cut['corners'];half=section['width']/2;normal=section['normal']
    along_start=[(corners[0][i]+corners[3][i])/2 for i in range(2)]
    along_end=[(corners[1][i]+corners[2][i])/2 for i in range(2)]
    fractions=sorted([i/50 for i in range(2,49)],key=lambda value:abs(value-.5))
    selected=None
    # Crowded views: keep the whole mark clear of every line, then only of other labels;
    # at last let the section line pass labels and find room for its two lettered ends alone.
    choices=((fraction,fits,extensions,whole) for fits,extensions,whole in
             ((layout.marker_fits,(10,6,3),True),(layout.fits,(10,6,3),True),
              (layout.marker_fits,(10,18,26,36,48,60),False),(layout.fits,(10,18,26,36,48,60),False))
             for fraction in fractions)
    for fraction,fits,extensions,whole in choices:
        origin=[along_start[i]+fraction*(along_end[i]-along_start[i]) for i in range(2)]
        a=project(convert([origin[i]-normal[i]*half for i in range(2)]));b=project(convert([origin[i]+normal[i]*half for i in range(2)]))
        length=math.dist(a,b)
        if length<.0001:continue
        u=[(b[i]-a[i])/length for i in range(2)]
        for extension in extensions:
            ends=[[a[i]-u[i]*extension for i in range(2)],[b[i]+u[i]*extension for i in range(2)]]
            for side in [1,-1]:
                d=[-u[1]*side,u[0]*side];tails=[[q[i]-d[i]*15 for i in range(2)] for q in ends]
                text_positions=[(tail[0]+3,tail[1]-4) for tail in tails]
                text_boxes=[layout.text_box(c,x,y,cut['section_label']) for x,y in text_positions]
                points=ends+tails;box=(min([q[0] for q in points]+[r[0] for r in text_boxes])-2,
                    min([q[1] for q in points]+[r[1] for r in text_boxes])-2,
                    max([q[0] for q in points]+[r[2] for r in text_boxes])+2,
                    max([q[1] for q in points]+[r[3] for r in text_boxes])+2)
                boxes=[box] if whole else [(min(q[0],tail[0],r[0])-2,min(q[1],tail[1],r[1])-2,
                    max(q[0],tail[0],r[2])+2,max(q[1],tail[1],r[3])+2) for q,tail,r in zip(ends,tails,text_boxes)]
                if not all(fits(item) for item in boxes):continue
                if cut.get('bevel') and side!=1:continue
                actual=cross_section(panel,cut,loops,fraction) if panel is not None else dict(section,origin=origin)
                if not actual:continue
                selected=(ends,tails,text_positions,d,u,box,boxes,actual,fraction);break
            if selected:break
        if selected:break
    if selected is None:
        c.restoreState()
        if cut.get('bevel'):
            cut['bevel_finding'].update(status='partial',reason='Spațiu insuficient pentru marcajul secțiunii')
            return
        raise ValueError('Nu există loc liber pentru marcajul secțiunii '+cut['section_label'])
    ends,tails,text_positions,d,u,box,boxes,actual,fraction=selected
    cut['section_detail']=actual
    for item in boxes:layout.reserve(item)
    layout.section_marks.append({'label':cut['section_label'],'box':box,'fraction':fraction})
    c.setStrokeColor(INK);c.setFillColor(INK);c.setLineWidth(.25);c.setDash([4,2,1,2]);c.line(*ends[0],*ends[1]);c.setDash()
    cleanup=hasattr(layout,'markers')
    if cleanup:layout.cleanup_strokes.append(tuple(ends))
    for q,tail,(x,y) in zip(ends,tails,text_positions):
        c.line(*tail,*q)
        c.line(*q,q[0]-d[0]*4+u[0]*1.5,q[1]-d[1]*4+u[1]*1.5)
        c.line(*q,q[0]-d[0]*4-u[0]*1.5,q[1]-d[1]*4-u[1]*1.5)
        if cleanup:
            layout.cleanup_strokes.append((tail,q))
            layout.capture(c,x,y,cut['section_label'],'secțiune',tail)
        c.drawString(x,y,cut['section_label'])
    c.restoreState()


def draw_detail(c,cut,x,top,scale=None):
    if cut.get('bevel'):
        draw_bevel_detail(c,cut,x,top)
        return
    data=cut['section_detail'];label=cut['section_label'];width=data['width'];depth=data['depth'];thickness=data['thickness']
    left,right=data['left'],data['right'];half=width/2
    if scale is None:scale=min(118/(right-left),45/thickness)
    ox=x+30-left*scale;oy=top-76
    p=lambda q:(ox+q[0]*scale,oy+q[1]*scale)
    # Normalize the local detail so the machined face and opening always face upward.
    # Native face classification still controls which plan view receives A-A.
    poly=[[left,0],[right,0],[right,thickness],[half,thickness],[half,thickness-depth],[-half,thickness-depth],[-half,thickness],[left,thickness]]
    c.saveState();c.setStrokeColor(INK);c.setLineWidth(.25);c.setFillColor(INK);c.setFont('Body',7)
    c.drawString(x+30,top,label+'–'+label)
    path=c.beginPath();path.moveTo(*p(poly[0]))
    for q in poly[1:]:path.lineTo(*p(q))
    path.close();c.saveState();c.clipPath(path,stroke=0);c.setStrokeColor(HexColor('#888888'));c.setLineWidth(.15)
    start=p([left,0]);end=p([right,thickness])
    for offset in range(-60,200,6):c.line(start[0]+offset,start[1]-2,start[0]+offset+60,end[1]+2)
    c.restoreState();c.drawPath(path,stroke=1,fill=0)
    # Break marks distinguish the cropped local material from an entire board width.
    for side,cropped in [(left,data['cropped_left']),(right,data['cropped_right'])]:
        if cropped:
            xx,yy=p([side,thickness/2]);c.setFillColorRGB(1,1,1);c.rect(xx-2,yy-5,4,10,stroke=0,fill=1)
            c.line(xx,yy-6,xx-2,yy-2);c.line(xx-2,yy-2,xx+2,yy+2);c.line(xx+2,yy+2,xx,yy+6)
    previous=getattr(c,'annotation_layout',None);c.annotation_layout=AnnotationLayout((x,top-DETAIL_HEIGHT,x+DETAIL_WIDTH,top+8))
    surface=thickness;floor=thickness-depth
    dimension(c,p([-half,surface]),p([half,surface]),p([0,thickness])[1]+12,fmt(width),color=MILL)
    dimension(c,p([half,surface]),p([half,floor]),p([right,0])[0]+10,fmt(depth),True,color=MILL)
    dimension(c,p([left,0]),p([left,thickness]),p([left,0])[0]-12,fmt(thickness),True,color=INK)
    c.annotation_layout=previous;c.restoreState()

def draw_bevel_detail(c,cut,x,top):
    data=cut['bevel']
    width,depth,thickness=(data[k] for k in ('width','depth','thickness'))
    (_,outer_z),(_,inner_z)=data['profile']
    right=width*1.65
    scale=min(118/right,40/thickness)
    p=lambda u,z:(x+30+u*scale,top-76+z*scale)
    remaining=[(0,0),(right,0),(right,thickness),(0,thickness)]
    if outer_z>inner_z:
        remaining=[(width,0),*remaining[1:],(0,outer_z),(width,inner_z)]
        if inner_z>0:
            remaining=[(0,inner_z),(0,0),*remaining[1:]]
    else:
        remaining=[*remaining[:3],(width,thickness),(width,inner_z),(0,outer_z)]
        if inner_z<thickness:
            remaining=[*remaining[:3],(0,thickness),(0,inner_z),*remaining[4:]]
    c.saveState();c.setFont('Body',7);c.setFillColor(INK);c.setStrokeColor(INK);c.setLineWidth(.25)
    label=cut['section_label']
    c.drawString(x+30,top,label+'–'+label+'    '+fmt(data['angle'])+'°')
    path=c.beginPath();path.moveTo(*p(*remaining[0]))
    for vertex in remaining[1:]:path.lineTo(*p(*vertex))
    path.close()
    c.saveState();c.clipPath(path,stroke=0);c.setStrokeColor(HexColor('#888888'));c.setLineWidth(.15)
    left,bottom=p(0,0)
    for offset in range(-60,180,6):c.line(left+offset,bottom-2,left+offset+60,bottom+42)
    c.restoreState();c.drawPath(path)
    c.setStrokeColor(MILL);c.line(*p(0,outer_z),*p(width,inner_z))
    c.setDash(3,2)
    c.line(*p(0,inner_z),*p(0,outer_z));c.line(*p(0,inner_z),*p(width,inner_z))
    c.setDash()
    c.setFillColor(INK)
    c.drawString(x+30,top-20,'Față')
    c.drawString(x+30,top-87,'Spate')
    c.setFillColor(MILL)
    c.drawString(x+80,top-20,fmt(width)+' × '+fmt(depth)+' mm')
    c.drawString(x+80,top-87,'G '+fmt(thickness)+' mm')
    if thickness-depth>.001:
        c.drawRightString(x+DETAIL_WIDTH-4,top-10,'Rest '+fmt(thickness-depth)+' mm')
    xx,yy=p(right,thickness/2)
    c.setStrokeColor(INK);c.setFillColorRGB(1,1,1);c.rect(xx-2,yy-5,4,10,stroke=0,fill=1)
    c.line(xx,yy-6,xx-2,yy-2);c.line(xx-2,yy-2,xx+2,yy+2);c.line(xx+2,yy+2,xx,yy+6)
    c.restoreState()
