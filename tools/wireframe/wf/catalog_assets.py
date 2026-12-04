"""Read and verify F01 matches in the separate supplier catalog library."""
import json
from pathlib import Path
import re

from wf.articles import visual
from wf.library_index import exact_text
from wf.asset_candidates import words
from wf.resource_registry import candidate_key


def article_identity(section, code, name, variant):
    return section, exact_text(code), exact_text(name), tuple(variant)


def reviewed_articles(index):
    registry = index.with_name('f01-decisions.json')
    if not registry.is_file():
        return {}
    data = json.loads(registry.read_bytes())
    if data['schema'] != 'paic.catalog.f01-decisions/1':
        raise ValueError('Format necunoscut pentru deciziile vizuale F01')
    decisions = {}
    for row in data['decisions']:
        key = article_identity(row['section'], row['code'], row['name'], row['variant'])
        if key in decisions:
            raise ValueError('Decizie vizuală duplicată pentru același articol')
        decisions[key] = row
    return decisions


def evidence_grade(row):
    grade = row.get('association', 'A')
    model_code = exact_text(row['model_code'])
    source_code = exact_text(row.get('code', row['model_code']))
    if grade == 'A':
        components = row.get('component_images', ())
        if components and (len(components) < 2 or not all(
                component.get('sha256') and component.get('code') for component in components)):
            return None
        return grade if model_code == source_code else None
    checks = row.get('checks', {})
    if grade == 'B':
        fields = ('manufacturer', 'family', 'construction', 'dimensions', 'components')
        if model_code == source_code or not row.get('identity_source'):
            return None
    elif grade == 'C':
        if row.get('standard') not in {'wood_dowel', 'confirmat', 'countersunk_chipboard_screw'}:
            return None
        fields = ('type', 'geometry', 'dimensions', 'material')
    elif grade == 'D':
        if not row.get('official_family') or not row.get('evidence'):
            return None
        fields = ('manufacturer', 'family', 'visible_form', 'visible_finish')
    else:
        return None
    return grade if all(isinstance(checks.get(field), list) and len(checks[field]) == 2
                        and checks[field][0] and checks[field][0] == checks[field][1]
                        for field in fields) else None


def candidate_pages(data, active, article):
    name = set(words(article['name']))
    relevant = {term for term in name if len(term) >= 4}
    attributes = {term for value in (*article.get('variant', ()), *article.get('display', {}).values())
                  if isinstance(value, (int, float, str)) for term in words(str(value))}
    code = exact_text(article['code'])
    normalized = candidate_key(code)
    pattern = re.compile(r'(?<![\w.])' + re.escape(code) + r'(?![\w.])') if code else None
    results = []
    for catalog_hash in sorted(active):
        edition = data['editions'][catalog_hash]
        for page in edition['pages']:
            strongest = None
            for line in page['lines']:
                label = exact_text(line['text'])
                terms = set(words(label))
                support = len(relevant & terms) + len(attributes & terms)
                if pattern and pattern.search(label) and (len(normalized) >= 4 or support >= 2):
                    rank, reason = 300 + support, 'literal_code'
                elif len(normalized) >= 4 and any(candidate_key(c) == normalized for c in line['codes']):
                    rank, reason = 200 + support, 'normalized_code'
                elif len(relevant) >= 3 and relevant <= terms:
                    rank, reason = 100 + support, 'commercial_description_terms'
                else:
                    continue
                if strongest is None or rank > strongest[0]:
                    strongest = rank, reason, line['text']
            if strongest:
                rank, reason, label = strongest
                results.append((rank, dict(catalog_sha256=catalog_hash, supplier=edition['supplier'],
                    edition=edition['edition'], page=page['page'], reason=reason, label=label)))
    return [row for _, row in sorted(results, key=lambda pair: -pair[0])[:8]]


def apply_catalog_assets(articles, index, data=None):
    index = Path(index).resolve(strict=True)
    if data is None:
        data = json.loads(index.read_bytes())
    if data['schema'] != 'paic.catalog.library/1':
        raise ValueError('Format de bibliotecă de cataloage necunoscut')
    active = {item['sha256'] for item in data['files'].values()}
    reviews = reviewed_articles(index)
    products={}
    for row in data['products']:
        key=article_identity('hardware',row['model_code'],row['model_name'],row.get('model_variant',()))
        if row['catalog_sha256'] in active and evidence_grade(row):
            products.setdefault(key,[]).append(row)
    for section, entries in articles['sections'].items():
        for article in entries:
            key = article_identity(section, article['code'], article['name'], article.get('variant', ()))
            current = article['visual']
            review = reviews.get(key)
            if current['status'] == 'verified':
                current['resolution'] = dict(state='confirmed_usable',
                    reason='Resursă existentă verificată pentru articol')
            elif review:
                current['resolution'] = dict(state=review['state'], reason=review['reason'],
                    candidates=review.get('candidates', []), method='persisted_review')
            else:
                current['resolution'] = dict(state='article_unidentified' if not article['code'] else
                    'image_unlinked' if current.get('ranked_candidates') or current.get('candidates') else
                    'image_unavailable', reason='Identitate sau resursă vizuală încă nedemonstrată')
    for article in articles['sections']['hardware']:
        existing = article['visual']
        if not article['code'] or (existing['status'] == 'verified' and existing.get('kind') != 'native_wireframe'):
            continue
        key=article_identity('hardware',article['code'],article['name'],article['variant'])
        rows=products.get(key,[])
        if not rows:
            if existing['resolution'].get('method') != 'persisted_review':
                candidates = candidate_pages(data, active, article)
                existing['catalog_candidates'] = candidates
                if candidates and existing['status'] != 'verified':
                    existing['resolution'] = dict(state='image_unlinked',
                        reason='Poziții candidate în catalog, asocierea imaginii rămâne de verificat')
            continue
        strongest = min((evidence_grade(row) for row in rows), key='ABDC'.index)
        rows = [row for row in rows if evidence_grade(row) == strongest]
        # Multiple editions may agree, but differing bytes require review.
        if len({row['sha256'] for row in rows}) != 1:
            article['visual']['catalog_status'] = 'ambiguous_catalog_photo'
            article['visual']['resolution'] = dict(state='image_unlinked',
                reason='Mai multe fotografii concurente din registru')
            continue
        row = rows[0]
        result = visual(index.parent, {row['product_path']})
        if result['status'] != 'verified' or result['sha256'] != row['sha256']:
            article['visual']['catalog_status'] = 'catalog_integrity_failed'
            article['visual']['resolution'] = dict(state='image_unavailable',
                reason='Fișier absent, nedecodabil sau cu amprentă diferită')
            continue
        article['visual'] = dict(result, method={
            'A': 'verified_supplier_catalog_photo',
            'B': 'demonstrated_commercial_equivalence',
            'C': 'generic_standard_assembly_photo',
            'D': 'official_family_photo',
        }[strongest], association=strongest, proof=row, rights='internal_pending_clearance',
            resolution=dict(state='confirmed_usable', scope='internal_prototype',
                            reason='Identitate verificată și fișier cu amprentă conformă'))
        articles['catalog_internal'] = True
