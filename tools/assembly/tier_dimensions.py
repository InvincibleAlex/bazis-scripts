"""Dimensions of an orthographic view, per tier and on every side (shared by Export Cote and Export Wireframe F3).

Each export prepares its own data and calls this module only for the dimensions:
- the tiers: the top-level assemblies of the model (e.g. 'Baza', 'Intermediar', 'Suspendate'),
  each with its bodies (its modules; loose panels count as covered space only);
- the view: two unit axes (u to the right, v upwards) in model coordinates, the drawn bounds
  and a function that places a view point (u, v) on the PDF page.

Rules:
- along the width, one chain per tier: tiers up to the top of the view go above it, the others below;
  the overall is the outermost line below;
- a middle tier (neither on the floor nor up to the top, e.g. open shelves) is drawn on the drawing,
  grey like the overall, halfway up its top compartment; it is left out of the view from above;
- along the height, one chain on the left (bodies at the left edge) and one on the right;
  the overall is the outermost line on the left;
- a stretch with no body is one dimension with its total; a gap repeated on stacked chains
  stays on the outermost one; a chain equal to another, or to the overall alone, is not repeated;
- the chain measures from its first body: a small empty end is its own dimension, number outside;
- hardware is not measured; in a view that shows the height the floor is where the feet stand;
- a number that does not fit goes outside the chain (at its ends) or one text height above (inside).

Values, legibility rule (a number must fit) and drawing style follow Export Cote.
"""
from collections import defaultdict

from reportlab.pdfbase.pdfmetrics import stringWidth

FONT = 6          # pt, every dimension number
FIRST_RAIL = 13   # pt from the drawing to the first chain
RAIL_STEP = 9.9   # pt between stacked chains: number (1.5 + 4.3 pt) and 4.1 pt of air to the next line
PT_MM = 25.4 / 72
# A stretch with no body is dimensioned as one total, with no extra text.
GAP = '{}'
# Space between the topmost chain and the line that separates the views (mm).
TOP_PADDING = 5
UP = (0, 1, 0)


def union(boxes):
    boxes = [b for b in boxes if b]
    if not boxes:
        return None
    return (tuple(min(b[0][i] for b in boxes) for i in range(3)),
            tuple(max(b[1][i] for b in boxes) for i in range(3)))


def tiers_from_tree(parents, names, boxes):
    """[(tier name, [(3D box, measured)])] from a model tree.

    parents: {id: parent id or None}; names: {id: name}; boxes: {id: 3D box} for the objects
    that carry geometry (no hardware). The tiers are the root's children that hold other objects;
    one such child only (e.g. a single module) is the only tier. In a tier with modules only the
    modules are measured; its loose panels count as covered space."""
    children = defaultdict(list)
    for key, parent in parents.items():
        children[parent].append(key)
    cache = {}

    def box(key):
        if key not in cache:
            cache[key] = union([boxes.get(key)] + [box(child) for child in children[key]])
        return cache[key]

    roots = [key for key, parent in parents.items() if parent is None or parent not in parents]
    root = roots[0] if len(roots) == 1 else None
    top = [key for key in (children[root] if root is not None else roots) if children[key] and box(key)]
    tier_keys = top if len(top) > 1 else top or ([root] if root is not None else roots)
    result = []
    for key in tier_keys:
        parts = [(box(child), bool(children[child])) for child in children[key] if box(child)]
        modules = any(measured for _, measured in parts)
        entries = [(b, measured or not modules) for b, measured in parts]
        if not entries and box(key):
            entries = [(box(key), True)]
        if entries:
            result.append((names.get(key) or str(key), entries))
    return result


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
        self.spans = spans  # [(a, b, weight)]; weight None: covered space only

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


def merge_side_by_side(lines):
    """Tiers on the same side whose widths do not overlap (modules next to each other) form one chain.

    In such a chain each tier is one body, measured from its leftmost to its rightmost point,
    so the chain reads module, space, module... (not the boards inside each module)."""
    def whole(line):
        weights = [w for _, _, w in line.spans if w is not None]
        return (min(a for a, _, _ in line.spans), max(b for _, b, _ in line.spans), max(weights) if weights else 1)

    groups = []
    for line in lines:
        a0, b0, _ = whole(line)
        for group in groups:
            if all(b0 <= whole(other)[0] + 1 or whole(other)[1] <= a0 + 1 for other in group):
                group.append(line)
                break
        else:
            groups.append([line])
    merged = []
    for group in groups:
        if len(group) == 1:
            merged.append(group[0])
            continue
        line = Line(' + '.join(member.label for member in group), [whole(member) for member in group])
        line.v_range = (min(m.v_range[0] for m in group), max(m.v_range[1] for m in group))
        merged.append(line)
    return merged


class Plan:
    """Chains of one view, per side: bottom/top along the width, left/right along the height.

    tiers: from tiers_from_tree (or [(name, [box, ...])]); basis: (u, v) unit vectors;
    bounds: (u0, v0, u1, v1) of what is drawn; model: 3D box of everything but hardware."""

    def __init__(self, tiers, basis, bounds, model=None):
        u, v = basis
        upright = tuple(v) == UP
        # Dimensions measure the bodies, not the hardware drawn around them (hangers, hinges).
        # The floor stays where the feet stand: the lowest drawn point when the view shows the height.
        if model:
            x0, x1 = project(model, u)
            y0, y1 = project(model, v)
            if upright:
                y0 = min(y0, bounds[1])
            bounds = (x0, y0, x1, y1)
        self.bounds = bounds
        x0, y0, x1, y1 = bounds
        tol_v = max(20, .05 * (y1 - y0))
        tol_u = max(20, .05 * (x1 - x0))
        bottom_middle, bottom_base, top = [], [], []
        left, right = [], []
        self.inner = []
        # Entries are (box, measured); a bare box counts as measured.
        tiers = [(name, [entry if isinstance(entry[1], bool) else (entry, True) for entry in boxes])
                 for name, boxes in tiers if boxes]
        if tiers:
            floor = min(b[0][1] for _, entries in tiers for b, _ in entries)
            ceiling = max(b[1][1] for _, entries in tiers for b, _ in entries)
        for name, entries in tiers:
            middle = len(tiers) > 1 and (min(b[0][1] for b, _ in entries) > floor + 20 and
                                         max(b[1][1] for b, _ in entries) < ceiling - 20)
            spans_u = [(*project(b, u), project(b, v), measured) for b, measured in entries]
            tv0 = min(s[2][0] for s in spans_u)
            tv1 = max(s[2][1] for s in spans_u)
            line = Line(name, [(a, b, (vb - va) if measured else None) for a, b, (va, vb), measured in spans_u])
            line.v_range = (tv0, tv1)
            for a, b, (va, vb), measured in spans_u:
                weight = (b - a) if measured else None
                if a <= x0 + tol_u:
                    left.append((va, vb, weight))
                if b >= x1 - tol_u:
                    right.append((va, vb, weight))
            if middle:
                # On the drawing when the view shows the height; left out of the view from above.
                if upright:
                    self.inner.append(line)
            elif tv1 >= y1 - tol_v and tv0 > y0 + tol_v:
                top.append((-tv1, line))
            elif tv0 <= y0 + tol_v:
                bottom_base.append((tv0, line))
            else:
                bottom_middle.append((-tv0, line))
        # From the drawing outwards; tiers side by side on one level share one chain.
        self.inner = merge_side_by_side(self.inner)
        self.sides = {
            'bottom': merge_side_by_side([line for _, line in sorted(bottom_middle, key=lambda r: r[0])]) +
                      merge_side_by_side([line for _, line in sorted(bottom_base, key=lambda r: r[0])]),
            'top': merge_side_by_side([line for _, line in sorted(top, key=lambda r: r[0])]),
            'left': [Line('stânga', left)] if left else [],
            'right': [Line('dreapta', right)] if right else [],
        }
        self._dedupe()

    def _spans(self):
        x0, y0, x1, y1 = self.bounds
        return {'bottom': (x0, x1), 'top': (x0, x1), 'left': (y0, y1), 'right': (y0, y1)}

    def _dedupe(self):
        span = self._spans()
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
        """At the real scale (pt per mm): drop chains that show only the overall or repeat another."""
        span = self._spans()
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

    def extent(self, side):
        """Space taken by the chains of one side, from the drawing outwards (pt)."""
        n = self.counts()[side]
        return FIRST_RAIL + (n - 1) * RAIL_STEP + FONT + 2 if n else 0

    def reserve(self):
        """Space around the view (left, top, right, bottom) in mm."""
        def side(name):
            return self.extent(name) * PT_MM if self.counts()[name] else 3
        top = side('top') + TOP_PADDING if self.counts()['top'] else 3
        return (side('left'), top, side('right'), side('bottom') + 3)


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


def placed(length, text, index, count):
    """(shift along the line, raise above it) for a number that does not fit its piece."""
    width = stringWidth(text, 'Body', FONT)
    if length >= width + 4:
        return 0, 0
    if index == 0:
        return -(length / 2 + width / 2 + 3), 0
    if index == count - 1:
        return length / 2 + width / 2 + 3, 0
    return 0, FONT


def annotate(canvas, plan, to_pdf, scale):
    """Draw the plan. to_pdf((u, v)) gives PDF points; scale is PDF points per model mm."""
    from export_dimensions import fmt
    x0, y0, x1, y1 = plan.bounds
    left, bottom = to_pdf((x0, y0))
    right, top = to_pdf((x1, y1))
    plan.settle(scale, fmt)
    report = {}
    for side, lines in plan.sides.items():
        vertical = side in ('left', 'right')
        lo, hi = (y0, y1) if vertical else (x0, x1)
        edge, outward = {'bottom': (bottom, -1), 'top': (top, 1), 'left': (left, -1), 'right': (right, 1)}[side]
        report[side] = []
        chains = shared_gaps_outermost([line.chain(lo, hi, scale, fmt) for line in lines])
        for index, (line, pieces) in enumerate(zip(lines, chains)):
            rail = edge + outward * (FIRST_RAIL + index * RAIL_STEP)
            report[side].append(dict(tier=line.label, chain=[text for *_, text in pieces]))
            for index_piece, (a, b, gap, label) in enumerate(pieces):
                shift, raise_ = placed((b - a) * scale, label, index_piece, len(pieces))
                if vertical:
                    pa, pb = [edge, bottom + (a - lo) * scale], [edge, bottom + (b - lo) * scale]
                else:
                    pa, pb = [left + (a - lo) * scale, edge], [left + (b - lo) * scale, edge]
                draw_dimension(canvas, pa, pb, rail, label, vertical, outward, shift=shift, raise_=raise_)
    # Middle tiers: on the drawing, grey like the overall, halfway up the tier's top compartment
    # (the matching piece of a height chain); only the bodies, no empty ends.
    guides = [line.chain(y0, y1, scale, fmt) for line in plan.sides['left'] + plan.sides['right']]
    report['inner'] = []
    for line in plan.inner:
        tv0, tv1 = line.v_range
        inside = next((found for found in ([(a, b) for a, b, gap, _ in pieces
                                            if not gap and a >= tv0 - 1 and b <= tv1 + 1] for pieces in guides)
                       if found), [])
        low, high = max(inside) if inside else (tv0, tv1)
        rail = bottom + ((low + high) / 2 - y0) * scale
        pieces = [piece for piece in line.chain(x0, x1, scale, fmt) if not piece[2]]
        report['inner'].append(dict(tier=line.label, chain=[text for *_, text in pieces],
                                    at=round((low + high) / 2, 1)))
        for index_piece, (a, b, _, label) in enumerate(pieces):
            shift, raise_ = placed((b - a) * scale, label, index_piece, len(pieces))
            pa, pb = [left + (a - x0) * scale, rail], [left + (b - x0) * scale, rail]
            draw_dimension(canvas, pa, pb, rail, label, False, 1, overall=True, shift=shift, raise_=raise_)
    # Overall: outermost below and on the left.
    counts = plan.counts()
    rail = bottom - (FIRST_RAIL + (counts['bottom'] - 1) * RAIL_STEP)
    draw_dimension(canvas, [left, bottom], [right, bottom], rail, fmt(x1 - x0), False, -1, overall=True)
    rail = left - (FIRST_RAIL + (counts['left'] - 1) * RAIL_STEP)
    draw_dimension(canvas, [left, bottom], [left, top], rail, fmt(y1 - y0), True, -1, overall=True)
    report['overall'] = dict(width=fmt(x1 - x0), height=fmt(y1 - y0))
    report['source'] = 'tier_dimensions: niveluri pe toate laturile, stil Export Cote'
    return report
