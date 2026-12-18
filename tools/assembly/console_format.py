import re
from datetime import datetime


def progress_line(line):
    if not line.strip():
        return line
    match = re.match(r'^([0-9]{1,2}:[0-9]{2}:[0-9]{2}) \| ', line)
    if match:
        stamp = match[1].zfill(8)
        line = line[match.end():]
    else:
        stamp = datetime.now().strftime('%H:%M:%S')
    return f'{stamp} | General | {line}'
