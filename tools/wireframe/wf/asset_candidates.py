"""Local discovery signals. Candidate results never authorize a visual."""
from difflib import SequenceMatcher
from pathlib import PurePosixPath
import re
import unicodedata

from wf.resource_registry import candidate_key


def words(value):
    return re.findall(r'[^\W_]+', unicodedata.normalize('NFC', value).casefold())


def metadata_strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from metadata_strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from metadata_strings(item)


class AssetCandidates:
    def __init__(self, records):
        self.entries = []
        for path, item in sorted(records.items()):
            stem = PurePosixPath(path).stem
            fields = [stem, item.get('category') or '']
            for key in ('descriptions', 'exif', 'iptc', 'xmp', 'documented_identities'):
                fields.extend(metadata_strings(item.get(key)))
            tokens = [words(field) for field in fields]
            self.entries.append((path, item, stem, tokens, set().union(*map(set, tokens))))

    def find(self, name, code, limit=8):
        name_tokens = words(name)
        code_tokens = words(code)
        code_key = candidate_key(code)
        meaningful = {word for word in name_tokens if len(word) >= 3}
        hits = []
        for path, item, stem, tokens, vocabulary in self.entries:
            signals = {}
            if code_key and stem.casefold() == code.casefold():
                signals['literal_filename_code'] = 100
            elif code_key and candidate_key(stem) == code_key:
                signals['normalized_filename_code'] = 90
            elif code_tokens and all(token in vocabulary for token in code_tokens):
                size = len(code_tokens)
                for index, field in enumerate(tokens):
                    if any(field[pos:pos + size] == code_tokens for pos in range(len(field) - size + 1)):
                        signals['bounded_filename_code' if index == 0 else 'metadata_or_category_code'] = 70
                        break
            overlap = meaningful & vocabulary
            dimensions = {token for token in name_tokens if token.isdecimal()}
            if len(overlap) >= 2:
                signals['name_term_overlap'] = round(30 * len(overlap) / len(meaningful))
                if dimensions and dimensions <= vocabulary:
                    signals['dimension_terms_present'] = 10
            if name_tokens and name_tokens == tokens[0]:
                signals['normalized_filename_name'] = 65
            elif overlap and len(stem) >= 7:
                similarity = SequenceMatcher(None, ' '.join(name_tokens), ' '.join(tokens[0])).ratio()
                if similarity >= .68:
                    signals['approximate_filename_name'] = round(20 * similarity)
            if signals:
                hits.append((sum(signals.values()), path, item, sorted(signals)))
        hits.sort(key=lambda hit: (-hit[0], hit[1]))
        return [dict(relative=path, signals=signals, score=score,
                     asset_status=item.get('status'), sha256=item.get('sha256'))
                for score, path, item, signals in hits[:limit]]
