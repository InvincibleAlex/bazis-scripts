"""Where Export Cote's shared code is (tools/assembly) and the F3 standard scale.

The F3 dimensions themselves are in tools/assembly/tier_dimensions.py, shared with Export Cote
(see wf/cote_tiers.py).
"""
import importlib
from math import ceil
import os
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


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
        if all((folder / name).is_file() for name in ('model_views.py', 'export_dimensions.py', 'tier_dimensions.py')):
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

