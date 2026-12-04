"""Selected local primitives from PAIC Export Cote. No installed runtime imports.
Development source hashes:
dimension_annotations.py: 763e692496d3659699dfb1c4aeaec78cf86d913edf6d7b28aa39369897ec2373
export_dimensions.py: 013b476215e4a49b90c2bbe6c660f138de142410f4f8fd24c482965e190a1399
dimension_page_layout.py: 844e634b01f012e6f450f40614c17f1174bf19b8e597d12e07d46b01efe475fe
model_views.py: f3762d8d7bdf94433d81db4b5ac12bf2638f1390bbc5836c36f18632ed6d6b0c
"""
import math
from decimal import Decimal, ROUND_HALF_UP
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.pdfmetrics import stringWidth
class AnnotationLayout:
    def __init__(self,bounds):self.bounds=bounds;self.boxes=[];self.placements=[];self.strokes=[];self.section_marks=[];self.underlines=[]
    @staticmethod
    def overlaps(a,b,gap=1.5):return not(a[2]+gap<b[0] or b[2]+gap<a[0] or a[3]+gap<b[1] or b[3]+gap<a[1])
    def fits(self,box):
        left,bottom,right,top=self.bounds
        return box[0]>=left and box[1]>=bottom and box[2]<=right and box[3]<=top and not any(self.overlaps(box,old) for old in self.boxes)
    def reserve(self,box):self.boxes.append(box)
    def add_stroke(self,c,start,end):
        a,b,cc,d,e,f=c._currentMatrix
        transform=lambda p:(a*p[0]+cc*p[1]+e,b*p[0]+d*p[1]+f)
        self.strokes.append((transform(start),transform(end)))
    @staticmethod
    def stroke_hits_box(start,end,box,padding=1):
        # Liang-Barsky segment clipping against a padded annotation rectangle.
        lo_x,lo_y,hi_x,hi_y=box;lo_x-=padding;lo_y-=padding;hi_x+=padding;hi_y+=padding
        dx=end[0]-start[0];dy=end[1]-start[1];low,high=0.,1.
        for p,q in [(-dx,start[0]-lo_x),(dx,hi_x-start[0]),(-dy,start[1]-lo_y),(dy,hi_y-start[1])]:
            if abs(p)<1e-12:
                if q<0:return False
            elif p<0:low=max(low,q/p)
            else:high=min(high,q/p)
            if low>high:return False
        return True
    def marker_fits(self,box):
        return self.fits(box) and not any(self.stroke_hits_box(a,b,box) for a,b in self.strokes)
    def text_box(self,c,x,y,text,centered=False,secondary_colors=(),secondary_rail=None):
        width=pdfmetrics.stringWidth(str(text),c._fontname,c._fontsize)
        left=x-width/2 if centered else x
        a,b,cc,d,e,f=c._currentMatrix
        bottom=y-2 if not secondary_colors else y-max(2,4+(len(secondary_colors)-1)*2.2)
        if secondary_colors and secondary_rail is not None:bottom=min(bottom,secondary_rail-4-(len(secondary_colors)-1)*2.2)
        points=[(a*px+cc*py+e,b*px+d*py+f) for px,py in [(left,bottom),(left+width,bottom),(left,y+c._fontsize+1),(left+width,y+c._fontsize+1)]]
        return (min(p[0] for p in points),min(p[1] for p in points),max(p[0] for p in points),max(p[1] for p in points))
    def draw(self,c,x,y,text,centered=False,target=None,secondary_colors=(),leader=True,secondary_rail=None,*,avoid_strokes=False,marker=None,marker_anchor=None):
        # Search beyond the initial neighborhood; an annotation is never silently dropped.
        candidates=[(0,0)]
        for radius in range(9,190,9):
            for dx,dy in [(0,1),(0,-1),(1,0),(-1,0),(1,1),(-1,1),(1,-1),(-1,-1)]:candidates.append((radius*dx,radius*dy))
        def available(box,xx,yy):
            if not avoid_strokes:return self.fits(box)
            if not self.marker_fits(box):return False
            if target is None:return True
            a,b,cc,d,e,f=c._currentMatrix
            def world(x,y):return (a*x+cc*y+e,b*x+d*y+f)
            start=world(*target);end=world(xx,yy-2)
            return not any(self.stroke_hits_box(start,end,old,padding=.3) for old in self.boxes)
        selected=None
        for dx,dy in candidates:
            if secondary_rail is not None and y+dy<secondary_rail+1.5:continue
            box=self.text_box(c,x+dx,y+dy,text,centered,secondary_colors,secondary_rail)
            if available(box,x+dx,y+dy):selected=(x+dx,y+dy,box);break
        if selected is None:
            # Deterministic free-space fallback within this view's reserved annotation region.
            a,b,cc,d,e,f=c._currentMatrix;det=a*d-b*cc
            for yy in range(math.ceil(self.bounds[1]+10),math.floor(self.bounds[3]-10),10):
                for xx in range(math.ceil(self.bounds[0]+10),math.floor(self.bounds[2]-10),10):
                    lx=(d*(xx-e)-cc*(yy-f))/det;ly=(-b*(xx-e)+a*(yy-f))/det
                    if secondary_rail is not None and ly<secondary_rail+1.5:continue
                    box=self.text_box(c,lx,ly,text,centered,secondary_colors,secondary_rail)
                    if available(box,lx,ly):selected=(lx,ly,box);break
                if selected:break
        if selected is None:raise ValueError('Nu există spațiu pentru toate cotele și reperele acestei vederi: '+str(text))
        xx,yy,box=selected;self.reserve(box);self.placements.append((str(text),box))
        line_index=None
        if leader and (target is not None or abs(xx-x)+abs(yy-y)>2):
            tx,ty=target if target is not None else (x,y-2)
            c.saveState();c.setLineWidth(.18);line_index=len(c._code);c.line(tx,ty,xx,yy-2);c.restoreState()
            if avoid_strokes:self.add_stroke(c,(tx,ty),(xx,yy-2))
        if hasattr(self,'markers'):
            if marker:
                self.capture(c,xx,yy,text,marker,marker_anchor or target or (x,y-2),line_index,
                             (tx,ty) if line_index is not None else None)
            else:
                self.fixed_text.append((str(text),self.glyph_bounds(c,xx,yy,text,centered)))
        if centered:c.drawCentredString(xx,yy,str(text))
        else:c.drawString(xx,yy,str(text))
        if secondary_colors:
            width=pdfmetrics.stringWidth(str(text),c._fontname,c._fontsize)
            center=xx if centered else xx+width/2;half=min(3,width*.375)
            a,b,cc,d,e,f=c._currentMatrix
            world=lambda p:(a*p[0]+cc*p[1]+e,b*p[0]+d*p[1]+f)
            c.saveState();c.setLineWidth(.25)
            for i,color in enumerate(secondary_colors):
                y_line=(yy-3.5 if secondary_rail is None else secondary_rail-3.5)-i*2.2;start=(center-half,y_line);end=(center+half,y_line)
                c.setStrokeColor(color);c.line(*start,*end);self.add_stroke(c,start,end)
                self.underlines.append({'text':str(text),'center':world((center,yy)),'start':world(start),'end':world(end)})
            c.restoreState()
        return box
def dimension_label(c,x,y,label,secondary_colors,rail=None):
    layout=getattr(c,'annotation_layout',None)
    if layout:
        layout.draw(c,x,y,label,centered=True,secondary_colors=secondary_colors,leader=False,secondary_rail=rail)
    else:
        c.drawCentredString(x,y,label)
        half=min(3,stringWidth(label,c._fontname,c._fontsize)*.375)
        for index,color in enumerate(secondary_colors):
            c.setStrokeColor(color);c.line(x-half,(y if rail is None else rail)-3.5-index*2.2,x+half,(y if rail is None else rail)-3.5-index*2.2)
def dimension(c,a,b,offset,label,vertical=False,color=None,secondary_colors=(),overall=False,font='Body',size=7):
    c.saveState();c.setStrokeColorRGB(.28,.28,.28);c.setFillColorRGB(.15,.15,.15);c.setLineWidth(.1*72/25.4);c.setFont(font,size)
    if color is not None:c.setStrokeColor(color);c.setFillColor(color)
    if overall:c.setFillAlpha(.5)
    layout=getattr(c,'annotation_layout',None)
    if layout:
        if vertical:segments=[(a,[offset-3,a[1]]),(b,[offset-3,b[1]]),([offset,a[1]],[offset,b[1]])]
        else:segments=[(a,[a[0],offset-3]),(b,[b[0],offset-3]),([a[0],offset],[b[0],offset])]
        for start,end in segments:layout.add_stroke(c,start,end)
    if vertical:
        x=offset;c.setStrokeAlpha(.5);c.line(a[0],a[1],x-3,a[1]);c.line(b[0],b[1],x-3,b[1]);c.setStrokeAlpha(.5 if overall else 1);c.line(x,a[1],x,b[1])
        for y in [a[1],b[1]]:c.line(x-2,y-2,x+2,y+2)
        c.translate(x-(3+max(0,len(secondary_colors)-1)*2.2 if secondary_colors else 1.5),(a[1]+b[1])/2);c.rotate(90)
        dimension_label(c,0,0,label,secondary_colors,rail=-(3+max(0,len(secondary_colors)-1)*2.2 if secondary_colors else 1.5))
    else:
        y=offset;c.setStrokeAlpha(.5);c.line(a[0],a[1],a[0],y-3);c.line(b[0],b[1],b[0],y-3);c.setStrokeAlpha(.5 if overall else 1);c.line(a[0],y,b[0],y)
        for x in [a[0],b[0]]:c.line(x-2,y-2,x+2,y+2)
        dimension_label(c,(a[0]+b[0])/2,y+(3+max(0,len(secondary_colors)-1)*2.2 if secondary_colors else 1.5),label,secondary_colors,rail=y)
    c.restoreState()
def grouped_coordinates(entries):
    groups=[]
    for entry in sorted(entries,key=lambda entry:entry[0]):
        value,color=entry[:2];source=entry[2] if len(entry)>2 else 'hole'
        if groups and not source.startswith('step:') and not groups[-1][0][2].startswith('step:') and value-groups[-1][0][0]<=.01:groups[-1].append((value,color,source))
        else:groups.append([(value,color,source)])
    return groups
def merge_opposite_coordinates(sides):
    """A datum coordinate is shared across opposite rails, regardless of color.
    Local chain segments are deliberately excluded: equal lengths can describe
    different pieces of the contour and must remain visible.
    """
    for primary,opposite in [('bottom','top'),('left','right')]:
        coordinates={}
        for side in [primary,opposite]:
            for entry in sides[side]:
                if entry[2].startswith('step:'):continue
                key=Decimal(str(entry[0])).quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
                coordinates.setdefault(key,{primary:[],opposite:[]})[side].append(entry)
        replacements={primary:[],opposite:[]}
        for group in coordinates.values():
            def score(side):
                entries=group[side]
                return (len(set(color for _,color,_ in entries)),any(source=='contour' for _,_,source in entries),len(entries))
            chosen=opposite if score(opposite)>score(primary) else primary
            for side in [chosen,opposite if chosen==primary else primary]:
                for entry in group[side]:
                    if entry not in replacements[chosen]:replacements[chosen].append(entry)
        for side in [primary,opposite]:
            sides[side]=[entry for entry in sides[side] if entry[2].startswith('step:')]+replacements[side]
    return sides
def visible_dimension_chain(candidates,lo,hi,scale,font,size,fmt):
    # Adapted: station positions and priorities come from native geometry.
    points=[lo,hi]
    def fits(a,b):
        return (b-a)*scale>=max(18,stringWidth(fmt(b-a),font,size)+8)
    for value in sorted(candidates,key=lambda value:(-candidates[value],value)):
        before=max(p for p in points if p<value)
        after=min(p for p in points if p>value)
        if fits(before,value) and fits(value,after):points.append(value)
    return sorted(points)
