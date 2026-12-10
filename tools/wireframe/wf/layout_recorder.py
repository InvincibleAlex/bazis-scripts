"""Canvas that also records what it draws, in mm from the sheet's top-left corner, for the layout editor."""
from base64 import b64encode
from io import BytesIO
import math

from PIL import Image
from reportlab.lib.colors import toColor
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen.canvas import Canvas


def css(color, gray=None):
    if gray is not None:
        value=round(gray*255)
        return f'rgb({value},{value},{value})'
    try:
        color=toColor(color)
    except Exception:
        return '#000'
    return f'rgb({round(color.red*255)},{round(color.green*255)},{round(color.blue*255)})'


def r2(value):
    return round(value,2)


class RecordingCanvas(Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.page_height=self._pagesize[1]
        self.pages=[[]]
        self.images=[]
        self._image_ids={}
        self._state=dict(matrix=(1,0,0,1,0,0),fill='#000',stroke='#000',fill_alpha=1,stroke_alpha=1,
                         width=1,dash=None,clip=None,font=kwargs.get('initialFontName','Helvetica'),
                         size=kwargs.get('initialFontSize',10))
        self._stack=[]
        # Set by the renderer around related drawing (e.g. one view's dimensions) to group it in the editor.
        self.layout_group=None

    # ---- graphics state -------------------------------------------------------------------------
    def saveState(self):
        super().saveState()
        self._stack.append(dict(self._state))

    def restoreState(self):
        super().restoreState()
        if self._stack:
            self._state=self._stack.pop()

    def _concat(self, a, b, c, d, e, f):
        A,B,C,D,E,F=self._state['matrix']
        self._state['matrix']=(A*a+C*b,B*a+D*b,A*c+C*d,B*c+D*d,A*e+C*f+E,B*e+D*f+F)

    # translate, rotate and scale all go through transform.
    def transform(self, a, b, c, d, e, f):
        super().transform(a,b,c,d,e,f)
        self._concat(a,b,c,d,e,f)

    def setFont(self, psfontname, size, leading=None):
        super().setFont(psfontname,size,leading)
        self._state.update(font=psfontname,size=size)

    def setFillColorRGB(self, r, g, b, alpha=None):
        super().setFillColorRGB(r,g,b,alpha)
        self._state['fill']=f'rgb({round(r*255)},{round(g*255)},{round(b*255)})'

    def setStrokeColorRGB(self, r, g, b, alpha=None):
        super().setStrokeColorRGB(r,g,b,alpha)
        self._state['stroke']=f'rgb({round(r*255)},{round(g*255)},{round(b*255)})'

    def setFillGray(self, gray, alpha=None):
        super().setFillGray(gray,alpha)
        self._state['fill']=css(None,gray)

    def setStrokeGray(self, gray, alpha=None):
        super().setStrokeGray(gray,alpha)
        self._state['stroke']=css(None,gray)

    def setFillColor(self, aColor, alpha=None):
        super().setFillColor(aColor,alpha)
        self._state['fill']=css(aColor)

    def setStrokeColor(self, aColor, alpha=None):
        super().setStrokeColor(aColor,alpha)
        self._state['stroke']=css(aColor)

    def setFillAlpha(self, a):
        super().setFillAlpha(a)
        self._state['fill_alpha']=a

    def setStrokeAlpha(self, a):
        super().setStrokeAlpha(a)
        self._state['stroke_alpha']=a

    def setLineWidth(self, width):
        super().setLineWidth(width)
        self._state['width']=width

    def setDash(self, array=[], phase=0):
        super().setDash(array,phase)
        dash=array if isinstance(array,(list,tuple)) else [array,phase]
        self._state['dash']=[r2(x/mm) for x in dash] if dash else None

    def clipPath(self, aPath, stroke=1, fill=0, fillMode=None):
        super().clipPath(aPath,stroke,fill,fillMode)
        points=self._path_points(aPath)
        if points:
            xs=[x for x,_ in points]
            ys=[y for _,y in points]
            self._state['clip']=[r2(min(xs)),r2(min(ys)),r2(max(xs)),r2(max(ys))]

    def showPage(self):
        super().showPage()
        self.pages.append([])
        self._state.update(matrix=(1,0,0,1,0,0),clip=None)
        self._stack=[]

    def save(self):
        super().save()
        if self.pages and not self.pages[-1]:
            self.pages.pop()

    # ---- geometry helpers -----------------------------------------------------------------------
    def _point(self, x, y):
        a,b,c,d,e,f=self._state['matrix']
        return ((a*x+c*y+e)/mm,(self.page_height-(b*x+d*y+f))/mm)

    def _scale(self):
        a,b,_,_,_,_=self._state['matrix']
        return math.hypot(a,b)

    def _add(self, element, points):
        xs=[x for x,_ in points]
        ys=[y for _,y in points]
        element['bbox']=[r2(min(xs)),r2(min(ys)),r2(max(xs)),r2(max(ys))]
        if self._state['clip']:
            element['clip']=self._state['clip']
        if self.layout_group:
            element['g']=self.layout_group
        self.pages[-1].append(element)

    def _path_points(self, path):
        points=[]
        for op in path._code:
            parts=op.split()
            if not parts:
                continue
            numbers=[]
            for part in parts[:-1]:
                try:
                    numbers.append(float(part))
                except ValueError:
                    pass
            kind=parts[-1]
            if kind=='re' and len(numbers)>=4:
                x,y,w,h=numbers[-4:]
                points+=[self._point(x,y),self._point(x+w,y),self._point(x+w,y+h),self._point(x,y+h),self._point(x,y)]
            elif kind in ('m','l') and len(numbers)>=2:
                points.append(self._point(*numbers[-2:]))
            elif kind in ('c','v','y') and len(numbers)>=2:
                points.append(self._point(*numbers[-2:]))
        return points

    def _stroke(self, element, stroke, fill):
        s=self._state
        if stroke:
            element.update(stroke=s['stroke'],lw=r2(max(s['width']*self._scale()/mm,.02)))
            if s['stroke_alpha']!=1:
                element['sa']=s['stroke_alpha']
            if s['dash']:
                element['dash']=s['dash']
        if fill:
            element['fill']=s['fill']
            if s['fill_alpha']!=1:
                element['fa']=s['fill_alpha']
        return element

    # ---- drawing --------------------------------------------------------------------------------
    def _text(self, x, y, text, align):
        text=str(text)
        if not text:
            return
        s=self._state
        width=pdfmetrics.stringWidth(text,s['font'],s['size'])
        left=x-width if align=='right' else x-width/2 if align=='center' else x
        a,b,_,_,_,_=s['matrix']
        angle=-math.degrees(math.atan2(b,a))
        scale=self._scale()
        anchor=self._point(x,y)
        size=s['size']*scale
        face=pdfmetrics.getFont(s['font']).face
        ascent=(getattr(face,'ascent',750) or 750)/1000*s['size']
        descent=(getattr(face,'descent',-250) or -250)/1000*s['size']
        corners=[self._point(left,y+descent),self._point(left+width,y+descent),
                 self._point(left+width,y+ascent),self._point(left,y+ascent)]
        element=dict(t='text',txt=text,x=r2(anchor[0]),y=r2(anchor[1]),align=align,font=s['font'],
                     pt=r2(size),w=r2(width*scale/mm),fill=s['fill'])
        if abs(angle)>.01:
            element['rot']=r2(angle)
        if s['fill_alpha']!=1:
            element['fa']=s['fill_alpha']
        self._add(element,corners)

    def drawString(self, x, y, text, *args, **kwargs):
        super().drawString(x,y,text,*args,**kwargs)
        self._text(x,y,text,'left')

    def drawRightString(self, x, y, text, *args, **kwargs):
        super().drawRightString(x,y,text,*args,**kwargs)
        self._text(x,y,text,'right')

    def drawCentredString(self, x, y, text, *args, **kwargs):
        super().drawCentredString(x,y,text,*args,**kwargs)
        self._text(x,y,text,'center')

    def line(self, x1, y1, x2, y2):
        super().line(x1,y1,x2,y2)
        a,b=self._point(x1,y1),self._point(x2,y2)
        self._add(self._stroke(dict(t='path',d=f'M{a[0]:.2f} {a[1]:.2f}L{b[0]:.2f} {b[1]:.2f}'),True,False),[a,b])

    def rect(self, x, y, width, height, stroke=1, fill=0):
        super().rect(x,y,width,height,stroke,fill)
        points=[self._point(x,y),self._point(x+width,y),self._point(x+width,y+height),self._point(x,y+height)]
        d='M'+'L'.join(f'{px:.2f} {py:.2f}' for px,py in points)+'Z'
        self._add(self._stroke(dict(t='path',d=d),stroke,fill),points)

    def circle(self, x_cen, y_cen, r, stroke=1, fill=0):
        super().circle(x_cen,y_cen,r,stroke,fill)
        points=[self._point(x_cen+r*math.cos(i*math.pi/16),y_cen+r*math.sin(i*math.pi/16)) for i in range(33)]
        d='M'+'L'.join(f'{px:.2f} {py:.2f}' for px,py in points)+'Z'
        self._add(self._stroke(dict(t='path',d=d),stroke,fill),points)

    def drawPath(self, aPath, stroke=1, fill=0, fillMode=None):
        super().drawPath(aPath,stroke,fill,fillMode)
        d=[]
        points=[]
        for op in aPath._code:
            parts=op.split()
            if not parts:
                continue
            kind=parts[-1]
            try:
                numbers=[float(p) for p in parts[:-1]]
            except ValueError:
                continue
            if kind=='re' and len(numbers)==4:
                x,y,w,h=numbers
                corners=[self._point(x,y),self._point(x+w,y),self._point(x+w,y+h),self._point(x,y+h)]
                d.append('M'+'L'.join(f'{px:.2f} {py:.2f}' for px,py in corners)+'Z')
                points+=corners
            elif kind in ('m','l') and len(numbers)==2:
                p=self._point(*numbers)
                d.append(f'{"M" if kind=="m" else "L"}{p[0]:.2f} {p[1]:.2f}')
                points.append(p)
            elif kind=='c' and len(numbers)==6:
                ps=[self._point(numbers[i],numbers[i+1]) for i in (0,2,4)]
                d.append('C'+' '.join(f'{px:.2f} {py:.2f}' for px,py in ps))
                points+=ps
            elif kind=='h':
                d.append('Z')
        if points:
            self._add(self._stroke(dict(t='path',d=''.join(d)),stroke,fill),points)

    def drawImage(self, image, x, y, width=None, height=None, mask=None, *args, **kwargs):
        result=super().drawImage(image,x,y,width,height,mask,*args,**kwargs)
        if width is None or height is None:
            return result
        corners=[self._point(x,y),self._point(x+width,y),self._point(x+width,y+height),self._point(x,y+height)]
        xs=[p[0] for p in corners]
        ys=[p[1] for p in corners]
        element=dict(t='image',img=self._image_index(image),x=r2(min(xs)),y=r2(min(ys)),
                     w=r2(max(xs)-min(xs)),h=r2(max(ys)-min(ys)))
        self._add(element,corners)
        return result

    def _image_index(self, image):
        key=id(image)
        if key in self._image_ids:
            return self._image_ids[key]
        data=None
        try:
            picture=image if isinstance(image,Image.Image) else getattr(image,'_image',None)
            if picture is None:
                name=image if isinstance(image,str) else getattr(image,'fileName',None)
                picture=Image.open(name) if isinstance(name,str) else None
            if picture is not None:
                picture=picture.copy()
                picture.thumbnail((900,900))
                alpha='A' in picture.getbands() or 'transparency' in picture.info
                picture=picture.convert('RGBA' if alpha else 'RGB')
                stream=BytesIO()
                picture.save(stream,'PNG' if alpha else 'JPEG',**({} if alpha else {'quality':80}))
                data=('data:image/png;base64,' if alpha else 'data:image/jpeg;base64,')+b64encode(stream.getvalue()).decode()
        except Exception:
            data=None
        self.images.append(data)
        self._image_ids[key]=len(self.images)-1
        return self._image_ids[key]

    def fonts(self):
        """Font files used by recorded text, for the editor to show the same faces."""
        found={}
        for page in self.pages:
            for element in page:
                if element['t']=='text' and element['font'] not in found:
                    face=pdfmetrics.getFont(element['font']).face
                    found[element['font']]=getattr(face,'filename',None)
        return found
