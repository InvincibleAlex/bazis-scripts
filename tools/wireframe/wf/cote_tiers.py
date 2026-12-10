"""F03 test mode: dimension chains per tier, on every side of each view.

Tiers are the top-level assemblies of the model (e.g. 'Baza', 'Intermediar', 'Suspendate');
their direct children are the bodies (modules, loose panels). For each view:

- along the width: one chain per tier. Tiers that reach the top of the view go above it;
  the others go below, the middle tiers closest to the drawing, then the base, then the overall;
- along the height: one chain on the left (bodies at the left edge) and one on the right;
- a stretch with no body of that tier/side becomes one dimension with its total;
- a chain equal to another (or to the overall alone) is drawn once, below/left kept.

Values, legibility rule and drawing style follow Export Cote (shared, read-only).
"""
from collections import defaultdict

from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth

from wf import cote_views

FONT = 6          # pt, every dimension number
FIRST_RAIL = 13   # pt from the drawing to the first chain
RAIL_STEP = 9.9   # pt between stacked chains: number (1.5 + 4.3 pt) and 4.1 pt of air to the next line
PT_MM = 25.4 / 72
# A stretch with no body is dimensioned as one total, with no extra text.
GAP = '{}'
# Space between the topmost chain and the line that separates the views (mm).
TOP_PADDING = 5


def bodies_by_tier(objects):
    """[(tier name, [(3D box, measured)])]; hardware is left out.

    In a tier with modules (sub-assemblies) only the modules are measured; its loose panels
    still count as covered space but do not cut the chain."""
    inventory = {row['id']: row for row in objects.inventory}
    children = defaultdict(list)
    for key, row in inventory.items():
        children[row['parent']].append(key)
    segments = {key: lines for key, role, _, lines in objects if role != 'hardware'}

    def box(key):
        points = []
        stack = [key]
        while stack:
            current = stack.pop()
            points += [p for line in segments.get(current, ()) for p in line]
            stack += children[current]
        if not points:
            return None
        return tuple(min(p[i] for p in points) for i in range(3)), tuple(max(p[i] for p in points) for i in range(3))

    root = next(key for key, row in inventory.items() if row['parent'] is None)
    top = [key for key in children[root] if inventory[key]['role'] == 'assembly' and box(key)]
    # One assembly only (e.g. a single module): it is the only tier.
    tier_keys = top if len(top) > 1 else top or [root]
    result = []
    for key in tier_keys:
        parts = [(b, inventory[child]['role'] == 'assembly') for child in children[key] for b in [box(child)] if b]
        modules = any(measured for _, measured in parts)
        boxes = [(b, measured or not modules) for b, measured in parts]
        if not boxes and box(key):
            boxes = [(box(key), True)]
        if boxes:
            result.append((inventory[key].get('name') or key, boxes))
    return result


def model_box(objects):
    """3D box of everything but hardware: what the dimensions measure."""
    points = [p for _, role, _, lines in objects if role != 'hardware' for line in lines for p in line]
    if not points:
        return None
    return tuple(min(p[i] for p in points) for i in range(3)), tuple(max(p[i] for p in points) for i in range(3))


def project(box, axis):
    """Min/max of a 3D box along one view axis (unit vector along x, y or z)."""
    (lo, hi), values = box, []
    for corner in ((x, y, z) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])):
        values.append(sum(a * b for a, b in zip(corner, axis)))
    return min(values), max(values)


class Line:
    """One chain: body extents along the axis, their weights and the covered stretches."""

    def __init__(self, label, spans):
        self.label = label
        self.spans = spans  # [(a, b, weight)]

    def key(self, lo, hi):
        """Raw breakpoints, to compare chains before the legibility filter."""
        points = {round(v * 2) / 2 for a, b, weight in self.spans if weight is not None
                  for v in (a, b) if lo + .5 < v < hi - .5}
        return tuple(sorted(points)), tuple(self.gaps(lo, hi))

    def gaps(self, lo, hi):
        covered = sorted((max(lo, a), min(hi, b)) for a, b, _ in self.spans if b > lo and a < hi)
        result, at = [], lo
        for a, b in covered:
            if a > at + .5:
                result.append((round(at, 1), round(a, 1)))
            at = max(at, b)
        if hi > at + .5:
            result.append((round(at, 1), round(hi, 1)))
        return result

    def chain(self, lo, hi, scale, fmt):
        """[(a, b, is_gap, label)] with the Export Cote legibility rule (labels must fit)."""
        gaps = self.gaps(lo, hi)

        def is_gap(a, b):
            # A piece counts as a gap when most of it has no body.
            empty = sum(max(0, min(b, g1) - max(a, g0)) for g0, g1 in gaps)
            return empty > (b - a) / 2

        def width(text):
            return stringWidth(text, 'Body', FONT) + 8

        def label(a, b):
            value = fmt(b - a)
            # 'gol ...' when it fits, otherwise the number alone.
            if is_gap(a, b) and (b - a) * scale >= max(18, width(GAP.format(value))):
                return GAP.format(value)
            return value

        def fits(a, b):
            return (b - a) * scale >= max(18, width(fmt(b - a)))

        candidates = {}
        for g0, g1 in gaps:
            for v in (g0, g1):
                candidates[v] = float('inf')
        for a, b, weight in self.spans:
            if weight is None:
                continue  # covered space only (loose panel next to modules)
            for v in (a, b):
                key = round(v, 1)
                # Body edges close to a gap boundary would hide the gap: the boundary wins.
                if any(abs(key - g) < 30 for g0, g1 in gaps for g in (g0, g1)) and candidates.get(key) != float('inf'):
                    continue
                candidates[key] = max(weight, candidates.get(key, 0))
        points = [lo, hi]
        # The chain measures from its first body to its last: an empty end is its own piece, however small.
        if gaps and gaps[0][0] <= lo + .5:
            points.append(gaps[0][1])
        if gaps and gaps[-1][1] >= hi - .5 and gaps[-1][0] not in points:
            points.append(gaps[-1][0])
        for value in sorted(candidates, key=lambda v: (-candidates[v], v)):
            if not lo < value < hi or value in points or any(abs(value - p) < .5 for p in points):
                continue
            before = max(p for p in points if p < value)
            after = min(p for p in points if p > value)
            if fits(before, value) and fits(value, after):
                points.append(value)
        points.sort()
        pieces = []
        for a, b in zip(points, points[1:]):
            gap = is_gap(a, b)
            if gap and pieces and pieces[-1][2]:
                a = pieces.pop()[0]  # one gap, its total
            pieces.append((a, b, gap))
        return [(a, b, gap, label(a, b)) for a, b, gap in pieces]

class Plan:
    """Chains of one view, per side: bottom/top along the width, left/right along the height."""

    def __init__(self, tiers, basis, bounds, model=None):
        u, v = basis
        # Dimensions measure the bodies, not the hardware drawn around them (hangers, hinges).
        # The floor stays where the feet stand: the lowest drawn point when the view looks at the height.
        if model:
            x0, x1 = project(model, u)
            y0, y1 = project(model, v)
            if tuple(v) == (0, 1, 0):
                y0 = min(y0, bounds[1])
            bounds = (x0, y0, x1, y1)
        self.bounds = bounds
        x0, y0, x1, y1 = bounds
        tol_v = max(20, .05 * (y1 - y0))
        tol_u = max(20, .05 * (x1 - x0))
        bottom_middle, bottom_base, top = [], [], []
        left, right = [], []
        # Middle tiers (open shelves): drawn on the drawing, at their own height, when the view shows
        # the height; left out of the view from above, where they repeat the front view.
        self.inner = []
        upright = tuple(v) == (0, 1, 0)
        # Entries are (box, measured); a bare box counts as measured.
        tiers = [(name, [entry if isinstance(entry[1], bool) else (entry, True) for entry in boxes])
                 for name, boxes in tiers]
        # A middle tier (neither on the floor nor up to the top, e.g. open shelves) is drawn
        # closest to the view on whichever side it lands; the outer tiers go outside it.
        floor = min(b[0][1] for _, entries in tiers for b, _ in entries)
        ceiling = max(b[1][1] for _, entries in tiers for b, _ in entries)
        for name, entries in tiers:
            middle = (min(b[0][1] for b, _ in entries) > floor + 20 and
                      max(b[1][1] for b, _ in entries) < ceiling - 20)
            spans_u = [(*project(b, u), project(b, v), measured) for b, measured in entries]
            tv0 = min(s[2][0] for s in spans_u)
            tv1 = max(s[2][1] for s in spans_u)
            line = Line(name, [(a, b, (vb - va) if measured else None) for a, b, (va, vb), measured in spans_u])
            line.v_range = (tv0, tv1)
            if middle:
                if upright:
                    self.inner.append(line)
                for a, b, (va, vb), measured in spans_u:
                    weight = (b - a) if measured else None
                    if a <= x0 + tol_u:
                        left.append((va, vb, weight))
                    if b >= x1 - tol_u:
                        right.append((va, vb, weight))
                continue
            if tv1 >= y1 - tol_v and tv0 > y0 + tol_v:
                top.append((not middle, -tv1, line))
            elif tv0 <= y0 + tol_v:
                bottom_base.append((tv0, line))
            else:
                bottom_middle.append((-tv0, line))
            for a, b, (va, vb), measured in spans_u:
                weight = (b - a) if measured else None
                if a <= x0 + tol_u:
                    left.append((va, vb, weight))
                if b >= x1 - tol_u:
                    right.append((va, vb, weight))
        # From the drawing outwards: middle tiers first, then the base (then the overall).
        self.sides = {
            'bottom': [line for _, line in sorted(bottom_middle)] + [line for _, line in sorted(bottom_base)],
            'top': [line for *_, line in sorted(top, key=lambda row: row[:2])],
            'left': [Line('stânga', left)] if left else [],
            'right': [Line('dreapta', right)] if right else [],
        }
        self._dedupe()

    def _dedupe(self):
        x0, y0, x1, y1 = self.bounds
        span = {'bottom': (x0, x1), 'top': (x0, x1), 'left': (y0, y1), 'right': (y0, y1)}
        for first, second in (('bottom', 'top'), ('left', 'right')):
            seen = set()
            for side in (first, second):
                kept = []
                for line in self.sides[side]:
                    key = line.key(*span[side])
                    # Same breakpoints as another chain, or only the overall: drawn once / not at all.
                    if key in seen or key == ((), ()):
                        continue
                    seen.add(key)
                    kept.append(line)
                self.sides[side] = kept

    def settle(self, scale, fmt):
        """At the real scale: drop chains that show only the overall or repeat another chain."""
        x0, y0, x1, y1 = self.bounds
        span = {'bottom': (x0, x1), 'top': (x0, x1), 'left': (y0, y1), 'right': (y0, y1)}
        for first, second in (('bottom', 'top'), ('left', 'right')):
            seen = set()
            for side in (first, second):
                kept = []
                for line in self.sides[side]:
                    pieces = line.chain(*span[side], scale, fmt)
                    key = tuple((round(a, 1), round(b, 1), text) for a, b, _, text in pieces)
                    if len(pieces) < 2 or key in seen:
                        continue
                    seen.add(key)
                    kept.append(line)
                self.sides[side] = kept
    def counts(self):
        """Rails per side, the overall included (bottom for the width, left for the height)."""
        return dict(bottom=len(self.sides['bottom']) + 1, top=len(self.sides['top']),
                    left=len(self.sides['left']) + 1, right=len(self.sides['right']))

    def reserve(self):
        """Space around the view (left, top, right, bottom) in mm, as cote_views.RESERVE."""
        def side(n):
            return (FIRST_RAIL + (n - 1) * RAIL_STEP + FONT + 2) * PT_MM if n else 3
        n = self.counts()
        top = side(n['top']) + TOP_PADDING if n['top'] else side(0)
        return (side(n['left']), top, side(n['right']), side(n['bottom']) + 3)


def draw_dimension(c, a, b, rail, label, vertical, outward, overall=False, shift=0, raise_=0):
    """Export Cote dimension style; extension lines run past the rail on the side away from the view."""
    c.saveState()
    c.setStrokeColorRGB(.28, .28, .28)
    c.setFillColorRGB(.15, .15, .15)
    c.setLineWidth(.2)
    c.setFont('Body', FONT)
    if overall:
        c.setFillAlpha(.5)
    over = 3 * outward
    if vertical:
        c.setStrokeAlpha(.5)
        c.line(a[0], a[1], rail + over, a[1])
        c.line(b[0], b[1], rail + over, b[1])
        c.setStrokeAlpha(.5 if overall else 1)
        c.line(rail, a[1], rail, b[1])
        for y in (a[1], b[1]):
            c.line(rail - 2, y - 2, rail + 2, y + 2)
        c.translate(rail - 1.5 - raise_, (a[1] + b[1]) / 2 + shift)
        c.rotate(90)
        c.drawCentredString(0, 0, label)
    else:
        c.setStrokeAlpha(.5)
        c.line(a[0], a[1], a[0], rail + over)
        c.line(b[0], b[1], b[0], rail + over)
        c.setStrokeAlpha(.5 if overall else 1)
        c.line(a[0], rail, b[0], rail)
        for x in (a[0], b[0]):
            c.line(x - 2, rail - 2, x + 2, rail + 2)
        c.drawCentredString((a[0] + b[0]) / 2 + shift, rail + 1.5 + raise_, label)
    c.restoreState()


def shared_gaps_outermost(chains):
    """A gap repeated on several stacked chains of one side stays only on the outermost one."""
    def span(piece):
        return round(piece[0], 1), round(piece[1], 1)
    result = []
    for index, pieces in enumerate(chains):
        outer = {span(p) for later in chains[index + 1:] for p in later if p[2]}
        result.append([p for p in pieces if not (p[2] and span(p) in outer)])
    return result


def annotate(canvas, plan, to_page, scale, py):
    tools = cote_views.cote()
    fmt = tools['fmt']
    x0, y0, x1, y1 = plan.bounds

    def to_pdf(point):
        x, top = to_page(point)
        return x * mm, py(top)

    left, bottom = to_pdf((x0, y0))
    right, top = to_pdf((x1, y1))
    pt_scale = scale * mm
    plan.settle(pt_scale, fmt)
    report = {}
    for side, lines in plan.sides.items():
        vertical = side in ('left', 'right')
        lo, hi = (y0, y1) if vertical else (x0, x1)
        edge, outward = {'bottom': (bottom, -1), 'top': (top, 1), 'left': (left, -1), 'right': (right, 1)}[side]
        report[side] = []
        chains = shared_gaps_outermost([line.chain(lo, hi, pt_scale, fmt) for line in lines])
        for index, (line, pieces) in enumerate(zip(lines, chains)):
            rail = edge + outward * (FIRST_RAIL + index * RAIL_STEP)
            report[side].append(dict(tier=line.label, chain=[text for *_, text in pieces]))
            for index_piece, (a, b, gap, label) in enumerate(pieces):
                # A piece too short for its number gets the number just outside, at the end of the chain.
                length = (b - a) * pt_scale
                text_width = stringWidth(label, 'Body', FONT)
                shift = raise_ = 0
                if length < text_width + 4:
                    if index_piece == 0:
                        shift = -(length / 2 + text_width / 2 + 3)
                    elif index_piece == len(pieces) - 1:
                        shift = length / 2 + text_width / 2 + 3
                    else:
                        raise_ = FONT  # in the middle: one text height above, clear of its neighbours
                if vertical:
                    pa, pb = [edge, bottom + (a - lo) * pt_scale], [edge, bottom + (b - lo) * pt_scale]
                else:
                    pa, pb = [left + (a - lo) * pt_scale, edge], [left + (b - lo) * pt_scale, edge]
                draw_dimension(canvas, pa, pb, rail, label, vertical, outward, shift=shift, raise_=raise_)
    # Middle tiers: on the drawing, grey like the overall, halfway up the tier's top compartment
    # (the matching piece of the height chain); only the bodies, no empty ends.
    guides = [line.chain(y0, y1, pt_scale, fmt) for line in plan.sides['left'] + plan.sides['right']]
    report['inner'] = []
    for line in plan.inner:
        tv0, tv1 = line.v_range
        # The first height chain (left, then right) with pieces inside this tier.
        inside = next((found for found in ([(a, b) for a, b, gap, _ in pieces if not gap and a >= tv0 - 1 and b <= tv1 + 1]
                                           for pieces in guides) if found), [])
        low, high = max(inside) if inside else (tv0, tv1)
        rail = bottom + ((low + high) / 2 - y0) * pt_scale
        pieces = [piece for piece in line.chain(x0, x1, pt_scale, fmt) if not piece[2]]
        report['inner'].append(dict(tier=line.label, chain=[text for *_, text in pieces], at=round((low + high) / 2, 1)))
        for index_piece, (a, b, _, label) in enumerate(pieces):
            length = (b - a) * pt_scale
            text_width = stringWidth(label, 'Body', FONT)
            shift = raise_ = 0
            if length < text_width + 4:
                if index_piece == 0:
                    shift = -(length / 2 + text_width / 2 + 3)
                elif index_piece == len(pieces) - 1:
                    shift = length / 2 + text_width / 2 + 3
                else:
                    raise_ = FONT
            pa, pb = [left + (a - x0) * pt_scale, rail], [left + (b - x0) * pt_scale, rail]
            draw_dimension(canvas, pa, pb, rail, label, False, 1, overall=True, shift=shift, raise_=raise_)
    # Overall: outermost below and on the left.
    counts = plan.counts()
    rail = bottom - (FIRST_RAIL + (counts['bottom'] - 1) * RAIL_STEP)
    draw_dimension(canvas, [left, bottom], [right, bottom], rail, fmt(x1 - x0), False, -1, overall=True)
    rail = left - (FIRST_RAIL + (counts['left'] - 1) * RAIL_STEP)
    draw_dimension(canvas, [left, bottom], [left, top], rail, fmt(y1 - y0), True, -1, overall=True)
    report['overall'] = dict(width=fmt(x1 - x0), height=fmt(y1 - y0))
    report['source'] = 'wf.cote_tiers (test): niveluri pe toate laturile, stil Export Cote'
    return report
