"""Emit exact, independent PDF segments in bounded paths."""
from collections import defaultdict

from reportlab.lib.rl_accel import fp_str


class StrokeSegments:
    def __init__(self):
        self.segments = {}

    def add(self, start, end, color, width):
        key = tuple(sorted((fp_str(start), fp_str(end))))
        if key[0] == key[1]:
            return
        previous = self.segments.get(key)
        if previous is None or width >= previous[3]:
            self.segments[key] = (start, end, color, width)

    def draw(self, canvas):
        groups = defaultdict(list)
        for start, end, color, width in self.segments.values():
            groups[width, color].append((start, end))
        canvas.saveState()
        try:
            for (width, color), segments in sorted(groups.items(), key=lambda item: item[0][0]):
                canvas.setStrokeColor(color)
                canvas.setLineWidth(width)
                for offset in range(0, len(segments), 512):
                    path = canvas.beginPath()
                    for start, end in segments[offset:offset+512]:
                        path.moveTo(*start)
                        path.lineTo(*end)
                    canvas.drawPath(path)
        finally:
            canvas.restoreState()
