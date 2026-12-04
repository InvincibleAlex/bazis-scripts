"""WF-04.5 offline resolver. A filename match is candidate evidence only."""
from collections import defaultdict
from pathlib import Path
import re
import unicodedata

from wf.articles import visual


IMAGE_SUFFIXES={'.jpg','.jpeg','.png','.bmp','.tif','.tiff','.gif','.webp','.ico'}


def candidate_key(value):
    return re.sub(r'[^\w]|_', '', unicodedata.normalize('NFKC',value).casefold())


def article_key(identity):
    return (identity['section'],identity.get('code') or '',identity.get('name') or '',
            identity.get('manufacturer') or '',identity.get('thickness'),
            tuple(identity.get('variant') or ()))


class ResourceIndex:
    """Build once per library. Never scan a folder per article."""

    def __init__(self, roots, entries=(), decor_links=()):
        self.roots={name:Path(path).resolve() for name,path in roots.items()}
        self.entries=defaultdict(list)
        self.decor_links=defaultdict(list)
        self.files=defaultdict(list)
        for row in entries:
            self.entries[article_key(row['identity'])].append(row)
        for link in decor_links:
            self.decor_links[article_key(link['identity'])].append(link)
        for name,root in self.roots.items():
            for path in root.rglob('*'):
                if path.suffix.casefold() in IMAGE_SUFFIXES and path.is_file():
                    self.files[candidate_key(path.stem)].append((name,str(path.relative_to(root))))

    def candidates(self, code):
        key=candidate_key(code or '')
        return sorted(self.files[key]) if key else []

    def _registered(self, rows, method):
        if not rows:
            return None
        if len(rows)!=1:
            return {'status':'ambiguous_registry','method':method,
                    'entries':[r.get('path') for r in rows]}
        row=rows[0]
        source=row.get('source')
        if row.get('verification')!='verified' or not source or not row.get('sha256'):
            return {'status':'documented_pending_verification','method':method,
                    'source':source,'path':row.get('path')}
        asset=visual(self.roots.get(row['root']),{row['path']})
        if asset['status']=='verified' and asset['sha256']!=row['sha256']:
            asset.pop('bytes',None)
            asset['status']='registry_hash_mismatch'
        return dict(asset,method=method,source=source)

    def resolve(self, identity, native_root=None, native_paths=()):
        if native_paths:
            direct=visual(self.roots.get(native_root),set(native_paths))
            if direct['status']!='missing_file':
                return dict(direct,method='native_material_path',source='BAZIS')
        else:
            direct=None
        key=article_key(identity)
        if not key[1] or not key[2]:
            return {'status':'insufficient_article_identity','candidates':self.candidates(key[1])}
        registered=self._registered(self.entries[key],'exact_article_registry')
        if registered:
            return registered
        if key[0]=='edges' and self.decor_links[key]:
            links=self.decor_links[key]
            if len(links)!=1:
                return {'status':'ambiguous_decor_link'}
            link=links[0]
            target=link['target']
            if (link.get('verification')!='verified' or not link.get('source')
                    or not link.get('decor_key') or link['decor_key']!=target.get('decor_key')
                    or target.get('section')!='materials'):
                return {'status':'unconfirmed_editorial_decor'}
            choices=[row for row in self.entries[article_key(target)]
                     if row.get('decor_key')==link['decor_key']]
            result=self._registered(choices,'verified_editorial_decor')
            if result:
                return dict(result,decor_source=link['source'],scope='F01_editorial_only')
        hits=self.candidates(key[1])
        return dict(direct or {'status':'candidate_only' if hits else 'unavailable'},
                    candidates=hits)
