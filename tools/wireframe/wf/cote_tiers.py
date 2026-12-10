"""F3 dimensions through the shared module of Export Cote (tools/assembly/tier_dimensions.py).

This file only turns the Wireframe capture into the shared module's input (tiers, model box)
and its page placement into a (u, v) -> PDF function. Every dimensioning rule lives in
tier_dimensions.py, the same code Export Cote uses for its 'Vederi' pages.
"""
import importlib

from reportlab.lib.units import mm

from wf import cote_views


def shared():
    """The shared dimensioning module, from the Export Cote folder found by cote_views."""
    cote_views.cote()
    return importlib.import_module('tier_dimensions')


def __getattr__(name):
    # Plan, Line, GAP, TOP_PADDING, ... come from the shared module.
    return getattr(shared(), name)


def _box(points):
    if not points:
        return None
    return tuple(min(p[i] for p in points) for i in range(3)), tuple(max(p[i] for p in points) for i in range(3))


def bodies_by_tier(objects):
    """Tiers of the captured model; hardware carries no geometry for the dimensions."""
    parents = {row['id']: row['parent'] for row in objects.inventory}
    names = {row['id']: row.get('name') or row['id'] for row in objects.inventory}
    boxes = {key: _box([p for line in lines for p in line]) for key, role, _, lines in objects if role != 'hardware'}
    return shared().tiers_from_tree(parents, names, {k: b for k, b in boxes.items() if b})


def model_box(objects):
    """3D box of everything but hardware: what the dimensions measure."""
    return _box([p for _, role, _, lines in objects if role != 'hardware' for line in lines for p in line])


def annotate(canvas, plan, to_page, scale, py):
    """Draw the shared plan on an F3 view: to_page gives sheet mm from the top-left corner."""
    def to_pdf(point):
        x, top = to_page(point)
        return x * mm, py(top)
    return shared().annotate(canvas, plan, to_pdf, scale * mm)
