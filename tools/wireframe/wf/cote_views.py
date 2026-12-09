"""F03 dimensions taken from Export Cote ('Vederi — modul'), without changing Export Cote.

Each view gets, below and on the left: one chain between visible board edges and
the overall dimension on a second rail. Choice of edges, legibility rule, rails
and drawing style all come from the Export Cote code itself (shared, read-only).
"""
import importlib
from math import ceil
import os
import sys
from pathlib import Path

from reportlab.lib.colors import black
from reportlab.lib.units import mm

ROOT = Path(__file__).resolve().parents[1]
# Rails as in Export Cote model_views: chain at 16 pt, overall at 34 pt from the view.
CHAIN_RAIL = 16
OVERALL_RAIL = 34
# Space kept around each F03 view (left, top, right, bottom) in mm: rails, labels, caption.
RESERVE = (15, 3, 3, 18)
BOARD_STYLES = ('visible', 'silhouette')


def common_scale(feasible):
    """Round to a standard scale (1:20, 1:25, ...) when it is within 8 %, else keep the fit."""
    denominator=1/feasible
    for standard in (1,2,5,10,20,25,50,100,200,500,1000):
        if denominator<=standard<=denominator*1.08:
            return 1/standard
    return 1000/ceil(denominator*1000)


def cote_folder():
    """Export Cote 'tools/assembly' folder, found relative to this package."""
    candidates = []
    if os.environ.get('PAIC_COTE_ASSEMBLY'):
        candidates.append(Path(os.environ['PAIC_COTE_ASSEMBLY']))
    # Share: Scripts/Export Wireframe - Cadru next to Scripts/Export Cote.
    candidates.append(ROOT.parent / 'Export Cote' / 'tools' / 'assembly')
    # Repository: tools/wireframe next to tools/assembly.
    candidates.append(ROOT.parent / 'assembly')
    if os.environ.get('PAIC_ROOT'):
        candidates.append(Path(os.environ['PAIC_ROOT']) / 'Scripts' / 'Export Cote' / 'tools' / 'assembly')
    for folder in candidates:
        if (folder / 'model_views.py').is_file() and (folder / 'export_dimensions.py').is_file():
            return folder
    raise FileNotFoundError('F03: nu găsesc Export Cote (tools/assembly) pentru cote. Căutat în: '
                            + '; '.join(str(x) for x in candidates))


_COTE = None


def cote():
    """Import the Export Cote dimension functions once (read-only use)."""
    global _COTE
    if _COTE is None:
        folder = str(cote_folder())
        if folder not in sys.path:
            sys.path.append(folder)
        fonts = importlib.import_module('assembly_fonts')
        dims = importlib.import_module('export_dimensions')
        views = importlib.import_module('model_views')
        fonts.register_body_font()
        _COTE = dict(chain=views.visible_dimension_chain, dimension=dims.dimension, fmt=dims.fmt,
                     folder=folder)
    return _COTE


def board_edges(segments, origin, to_pdf):
    """Visible board edges in points, relative to the view's lower-left corner."""
    ox, oy = origin
    result = []
    for line in segments:
        if segments.styles.get(line) not in BOARD_STYLES:
            continue
        a, b = (to_pdf(p) for p in line)
        result.append(([a[0] - ox, a[1] - oy], [b[0] - ox, b[1] - oy]))
    return result


def annotate(canvas, segments, bounds, to_page, scale, py, *, dry=False):
    """Draw the Export Cote chain + overall dimensions below and left of one view."""
    tools = cote()
    x0, y0, x1, y1 = bounds

    def to_pdf(point):
        x, top = to_page(point)
        return x * mm, py(top)

    left, bottom = to_pdf((x0, y0))
    right, top = to_pdf((x1, y1))
    pt_scale = scale * mm
    edges = board_edges(segments, (left, bottom), to_pdf)
    report = {}
    for axis, vertical in ((0, False), (1, True)):
        lo, hi = (y0, y1) if vertical else (x0, x1)
        points = tools['chain'](edges, int(vertical), lo, hi, pt_scale)
        chain = len(points) > 2
        values = [tools['fmt'](b - a) for a, b in zip(points, points[1:])] if chain else []
        report['vertical' if vertical else 'horizontal'] = dict(
            overall=tools['fmt'](hi - lo), chain=values, positions=points if chain else [lo, hi])
        if dry:
            continue

        def anchor(value):
            offset = (value - lo) * pt_scale
            return [left, bottom + offset] if vertical else [left + offset, bottom]
        base = left if vertical else bottom
        for a, b in zip(points, points[1:]) if chain else []:
            tools['dimension'](canvas, anchor(a), anchor(b), base - CHAIN_RAIL, tools['fmt'](b - a),
                               vertical=vertical, color=black)
        end = [left, top] if vertical else [right, bottom]
        tools['dimension'](canvas, [left, bottom], end, base - (OVERALL_RAIL if chain else CHAIN_RAIL),
                           tools['fmt'](hi - lo), vertical=vertical, color=black, overall=True)
    report['source'] = 'Export Cote model_views.visible_dimension_chain / export_dimensions.dimension'
    return report
