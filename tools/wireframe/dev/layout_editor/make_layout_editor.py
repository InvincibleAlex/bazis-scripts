"""One-off: build the HTML layout editor from a capture of a real Export Wireframe run.

Not part of the installed export. It reruns the renderer on a saved capture with a recording
canvas, so the page shows exactly what the PDF contains, then writes a single HTML file.

    python make_layout_editor.py <capture.json> <editor.html> [renderer options...]

Renderer options are the same as render_wireframe.py (e.g. --sheets 01 03 --native-fonts
--commercial-xml spec.xml --texture-root ... --logo ... --footer ...).
"""
from contextlib import contextmanager
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
for folder in (ROOT, HERE):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))

from layout_editor import build  # noqa: E402
from layout_recorder import RecordingCanvas  # noqa: E402


@contextmanager
def recording():
    """Patch the renderer so every Canvas it opens also records; yields the canvases."""
    import wf.render as render_module
    from wf import cote_views
    canvases = []

    class Canvas(RecordingCanvas):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            canvases.append(self)

    keys = list(render_module.CAPTIONS)
    original_canvas, original_annotate = render_module.Canvas, cote_views.annotate

    def annotate(canvas, *args, **kwargs):
        # F3 annotates its views in CAPTIONS order: group each view's dimensions.
        count = getattr(canvas, 'cote_count', 0)
        canvas.cote_count = count + 1
        canvas.layout_group = f'{keys[count % len(keys)]}.cote'
        try:
            return original_annotate(canvas, *args, **kwargs)
        finally:
            canvas.layout_group = None

    from wf import cote_tiers
    original_tiers = cote_tiers.annotate

    def annotate_tiers(canvas, *args, **kwargs):
        count = getattr(canvas, 'cote_count', 0)
        canvas.cote_count = count + 1
        canvas.layout_group = f'{keys[count % len(keys)]}.cote'
        try:
            return original_tiers(canvas, *args, **kwargs)
        finally:
            canvas.layout_group = None

    render_module.Canvas, cote_views.annotate, cote_tiers.annotate = Canvas, annotate, annotate_tiers
    try:
        yield canvases
    finally:
        render_module.Canvas, cote_views.annotate, cote_tiers.annotate = (original_canvas, original_annotate,
                                                                          original_tiers)


def layout_of(canvas, report):
    return dict(pages=canvas.pages, images=canvas.images, fonts=canvas.fonts(), boxes=report)


def main(argv):
    if len(argv) < 2:
        raise SystemExit(__doc__)
    capture, target, options = Path(argv[0]), Path(argv[1]), argv[2:]
    import render_wireframe
    with TemporaryDirectory() as folder:
        pdf = Path(folder) / 'editor.pdf'
        diagnostic = Path(folder) / 'editor.wf.json'
        sys.argv = ['render_wireframe.py', str(capture), str(pdf), '--diagnostic', str(diagnostic), *options]
        # The renderer stamps its installed version; a source checkout has no runtime.json.
        stub = ROOT / 'runtime.json'
        made = not stub.exists()
        if made:
            stub.write_text(json.dumps({'version': 'editor-asezare'}), encoding='utf-8')
        try:
            with recording() as canvases:
                render_wireframe.main()
        finally:
            if made:
                stub.unlink(missing_ok=True)
        receipt = json.loads(diagnostic.read_text(encoding='utf-8'))
        config = json.loads((ROOT / 'resources/typography.json').read_text(encoding='utf-8-sig'))
        html = build(layout_of(canvases[-1], receipt['pages']), config, receipt['source'],
                     target.with_suffix('.pdf').name)
    target.write_text(html, encoding='utf-8')
    print(f'Editor: {target} ({len(html) // 1024} KB)')


if __name__ == '__main__':
    main(sys.argv[1:])
