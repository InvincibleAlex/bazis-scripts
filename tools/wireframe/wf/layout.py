"""Measure, allocate and fit A4 portrait boxes, with coordinates from top-left."""
from dataclasses import dataclass
import json
from pathlib import Path

PAGE = (210,297)


def side_margin():
    """Left and right sheet margin (mm), from resources/typography.json pages.side_mm."""
    try:
        path=Path(__file__).resolve().parents[1]/'resources'/'typography.json'
        value=json.loads(path.read_text(encoding='utf-8-sig'))['pages']['side_mm']
    except (OSError,ValueError,KeyError,TypeError):
        return 10
    if not isinstance(value,(int,float)) or not 0<=value<=40:
        raise ValueError('typography.json: pages.side_mm trebuie să fie între 0 și 40 mm')
    return value


# Side margin (mm); every page, header, footer and list spans the width between both sides.
LEFT = side_margin()
WIDTH = PAGE[0]-2*LEFT
BOTTOM_MARGIN = 5


@dataclass(frozen=True)
class Box:
    x: float
    top: float
    width: float
    height: float

    def inset(self, pad):
        if 2*pad>=min(self.width,self.height):
            raise ValueError('Padding mai mare decât zona de conținut')
        return Box(self.x+pad,self.top+pad,self.width-2*pad,self.height-2*pad)


@dataclass(frozen=True)
class Zone:
    name: str
    measured: float
    minimum: float
    maximum: float
    grow: float = 0
    visible: bool = True


def stack(area, zones, gap):
    active=[zone for zone in zones if zone.visible]
    if len({x.name for x in active})!=len(active) or gap<0:
        raise ValueError('Casete duplicate sau spațiere invalidă')
    heights={}
    for zone in active:
        h=max(zone.measured,zone.minimum)
        if not 0<=zone.minimum<=h<=zone.maximum or zone.grow<0:
            raise ValueError(f'Limite sau conținut incompatibil: {zone.name}')
        heights[zone.name]=h
    left=area.height-sum(heights.values())-max(0,len(active)-1)*gap
    if left<-1e-9:
        raise ValueError('Conținutul depășește aria imprimabilă')
    while left>1e-8:
        flexible=[z for z in active if z.grow and heights[z.name]+1e-8<z.maximum]
        if not flexible:
            break
        used=0
        for z in flexible:
            delta=min(z.maximum-heights[z.name],left*z.grow/sum(x.grow for x in flexible))
            heights[z.name]+=delta
            used+=delta
        left-=used
    top=area.top
    result={}
    for z in active:
        result[z.name]=Box(area.x,top,area.width,heights[z.name])
        top+=heights[z.name]+gap
    return result


def columns(box, count, gap):
    width=(box.width-(count-1)*gap)/count
    if width<=0:
        raise ValueError('Coloane fără spațiu disponibil')
    return [Box(box.x+i*(width+gap),box.top,width,box.height) for i in range(count)]


def fit(boxes, bounds):
    if boxes.keys()!=bounds.keys() or not boxes:
        raise ValueError('Casetele și vederile trebuie să corespundă')
    limits=[]
    for key,rect in boxes.items():
        x0,y0,x1,y1=bounds[key]
        limits.extend([space/extent for space,extent in ((rect.width,x1-x0),(rect.height,y1-y0)) if extent>0])
    if not limits or min(limits)<=0:
        raise ValueError('Geometria nu se poate încadra')
    return min(limits)


def placement(box,bounds,scale):
    x0,y0,x1,y1=bounds
    origin=(box.x+(box.width-(x1-x0)*scale)/2,
            box.top+(box.height-(y1-y0)*scale)/2)
    return lambda point:(origin[0]+(point[0]-x0)*scale,origin[1]+(y1-point[1])*scale)


def brand_box(pages=None):
    """Brand header: logo on the left, project and order on the right, same line."""
    pages=pages or {}
    return Box(LEFT,pages.get('brand_top_mm',8),WIDTH,pages.get('brand_height_mm',9))


def footer_box(pages=None):
    """Footer: address on the left, e-mail and site on the right, no page numbers."""
    pages=pages or {}
    height=pages.get('footer_height_mm',5)
    return Box(LEFT,PAGE[1]-pages.get('footer_bottom_mm',BOTTOM_MARGIN)-height,WIDTH,height)


def content_top(pages=None):
    brand=brand_box(pages)
    return brand.top+brand.height+(pages or {}).get('brand_gap_mm',2)


def sheet_boxes(sheet, measure, pages=None):
    pages=pages or {}
    # Every sheet starts under the brand header (logo left, project right).
    top=content_top(pages)
    bottom=PAGE[1]-pages.get('bottom_mm',15)
    if not 0<=top<bottom<=PAGE[1]:
        raise ValueError('Rezerve de pagină incompatibile cu formatul A4')
    area=Box(LEFT,top,WIDTH,bottom-top)
    header=Zone('identity',measure('Identification',9),8,16)
    def view(name,minimum,maximum=230,grow=1):
        return Zone(name,minimum,minimum,maximum,grow)
    if sheet=='01':
        return stack(area,[header,view('iso',108),Zone('caption',measure('Caption',8.5),5,9),
            Zone('materials',measure('Materiale',9)+14,23,40),
            Zone('edges',measure('Canturi',9)+8,16,34),
            Zone('hardware',measure('Feronerie',9)+17,27,50)],2)
    if sheet=='02':
        identity=stack(area,[header],0)['identity']
        view_top=identity.top+identity.height+2
        return {'identity':identity,'fill':Box(area.x,view_top,area.width,bottom-view_top)}
    plan=stack(area,[header,view('front',88,115,2),view('top',44,80),
                     view('sides',63,105,2)],2)
    plan['left'],plan['right']=columns(plan.pop('sides'),2,4)
    return plan

def fit_material_views(area, bounds, caption_height, gap=4):
    """Center each F02 view and its caption in its own display band."""
    band_height=(area.height-(len(bounds)-1)*gap)/len(bounds)
    view_height=band_height-caption_height
    if view_height<=0:
        raise ValueError('F02: vederile nu încap pe A4')
    limits={key:Box(area.x,area.top,area.width,view_height) for key in bounds}
    scale=fit(limits,bounds)
    slots={}
    for index,(key,(_,y0,_,y1)) in enumerate(bounds.items()):
        height=(y1-y0)*scale
        band_top=area.top+index*(band_height+gap)
        top=band_top+(view_height-height)/2
        slots[key]=Box(area.x,top,area.width,height)
    return slots,scale



def annotation_slot(box, reserve=(13,4,11,10)):
    left,top,right,bottom=reserve
    if min(reserve)<0 or left+right>=box.width or top+bottom>=box.height:
        raise ValueError('Rezervă de cote invalidă')
    return Box(box.x+left,box.top+top,box.width-left-right,box.height-top-bottom)


def fit_orthogonal(boxes,bounds,reservations=None):
    """Maximize common scale within the existing front/top/two-sides layout."""
    # Keep the full WF-02 annotations reserve on every view. Same row
    # order and span as Rev. 0.1, with orthographic aspect ratio unchanged.
    rows=(('front',),('top',),('left','right'))
    reservations=reservations or {}
    def reserve(k):
        return reservations.get(k,(13,4,11,10))
    def horizontal(k):
        l,_,r,_=reserve(k)
        return l+r
    def vertical(k):
        _,a,_,b=reserve(k)
        return a+b
    area=boxes['left'].top+boxes['left'].height-boxes['front'].top
    gap=boxes['top'].top-boxes['front'].top-boxes['front'].height
    usable=area-2*gap
    def extents(k):
        x,y,u,v=bounds[k]
        return u-x,v-y
    maximum=min((boxes[k].width-horizontal(k))/extents(k)[0]
                for k in bounds if extents(k)[0]>0)
    def required(scale):
        return [max(vertical(k)+max(7,scale*extents(k)[1]) for k in keys)
                for keys in rows]
    if maximum<=0:
        raise ValueError("F03: anvelopele cotelor depășesc lățimea disponibilă pe A4")
    lo,hi=0,maximum
    if sum(required(0))>usable:
        raise ValueError('Arie F03 insuficientă pentru rezerve')
    for _ in range(48):
        mid=(lo+hi)/2
        if sum(required(mid))<=usable:lo=mid
        else:hi=mid
    heights=required(lo)
    slack=max(0,usable-sum(heights))
    top=boxes['front'].top
    new_boxes=dict(boxes)
    total=sum(heights)
    for keys,h in zip(rows,heights):
        h+=slack*h/total
        for k in keys:
            box=boxes[k]
            new_boxes[k]=Box(box.x,top,box.width,h)
        top+=h+gap
    return new_boxes
