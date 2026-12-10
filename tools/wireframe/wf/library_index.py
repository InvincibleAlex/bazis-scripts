"""Persistent, read-only visual-library inventory and local documentary resolution."""
from collections import defaultdict
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path, PureWindowsPath
import re
from tempfile import NamedTemporaryFile
import unicodedata

from PIL import Image, ExifTags, IptcImagePlugin
from wf.resource_registry import IMAGE_SUFFIXES, candidate_key
from wf.articles import visual
from wf.asset_candidates import AssetCandidates, words


def exact_text(text):
    return ' '.join(unicodedata.normalize('NFC', text).casefold().split())


def metadata_value(value):
    if isinstance(value, bytes):
        return value.decode('utf8', errors='replace')
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, (tuple, list)):
        return [metadata_value(x) for x in value]
    if isinstance(value, dict):
        return {str(k):metadata_value(v) for k,v in value.items()}
    return str(value)


def inspect(path):
    raw=path.read_bytes()
    result={'sha256':sha256(raw).hexdigest()}
    try:
        with Image.open(BytesIO(raw)) as im:
            im.load()
            exif=im.getexif()
            iptc=IptcImagePlugin.getiptcinfo(im) or {}
            description={k:v for k,v in im.info.items() if isinstance(v,str)
                         or k in ('comment','description','xml','xmp')}
            result.update(status='indexed',format=im.format,size=list(im.size),
                exif=metadata_value({ExifTags.TAGS.get(k,k):v for k,v in exif.items()}),
                iptc=metadata_value(iptc),xmp=metadata_value(im.info.get('xmp') or im.info.get('XML:com.adobe.xmp')),
                descriptions=metadata_value(description))
    except (OSError,ValueError,Image.DecompressionBombError) as exc:
        result.update(status='undecodable',error=type(exc).__name__)
    return result


class LibraryIndex:
    def __init__(self, root, cache, share_root=None, editorial_register=None, extra_aliases=()):
        self.root=Path(root).resolve(strict=True)
        self.cache=Path(cache).resolve()
        if self.cache.is_relative_to(self.root):
            raise ValueError('Indexul trebuie scris în afara bibliotecii')
        self.share_roots=[PureWindowsPath(p) for p in (share_root,*extra_aliases) if p]
        self.editorial_register=editorial_register
        self.records={}
        self.by_stem=defaultdict(list)
        self.documented=defaultdict(list)
        self.registers=[]
        self.discovery=None
        self.visual_cache={}
        self.rank_cache=None
        self.rank_signature=None

    def update(self):
        try:
            previous=json.loads(self.cache.read_bytes())
        except FileNotFoundError:
            previous={}
        if previous and (previous.get('version')!=1 or previous.get('root')!=str(self.root)):
            raise ValueError('Indexul existent apartine altei biblioteci sau versiuni')
        old=previous.get('images',{}) if previous.get('root')==str(self.root) and previous.get('version')==1 else {}
        reused=0
        self.records={}
        self.discovery=None
        self.visual_cache.clear()
        self.rank_signature=None
        self.documented.clear()
        self.registers=[]
        for relative,path,s in self._images():
                name=path.name
                # Size and times only: one directory listing gives them without a network call per file.
                stamp=[s.st_size,s.st_mtime_ns,s.st_ctime_ns]
                item=old.get(relative)
                if item and item['stamp'][:3]==stamp and item.get('status')!='inaccessible':
                    self.records[relative]=item
                    reused+=1
                else:
                    try:
                        info=inspect(path)
                    except OSError:
                        info={'status':'inaccessible'}
                    self.records[relative]=dict(info,stamp=stamp,name=name,relative=relative,
                        absolute=str(path),category=Path(relative).parts[0] if '/' in relative else None,
                        filename_code_candidate=path.stem)
        self.by_stem.clear()
        for relative,item in self.records.items():
            self.by_stem[candidate_key(Path(relative).stem)].append(relative)
        self._load_registers()
        stats=dict(total=len(self.records),reused=reused,inspected=len(self.records)-reused,
                   added=len(set(self.records)-set(old)),removed=len(set(old)-set(self.records)),
                   changed=len(self.records)-reused-len(set(self.records)-set(old)))
        payload=dict(version=1,root=str(self.root),images=self.records,registers=self.registers,stats=stats)
        self.cache.parent.mkdir(parents=True,exist_ok=True)
        with NamedTemporaryFile(mode='w',encoding='utf8',dir=self.cache.parent,delete=False) as stream:
            temporary=Path(stream.name)
        try:
            temporary.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding='utf8')
            temporary.replace(self.cache)
        finally:
            temporary.unlink(missing_ok=True)
        return stats

    def _images(self):
        """Yield (relative, path, stat) for library images, in os.walk order (files before subfolders)."""
        def scan(folder, prefix, linked):
            try:
                entries=list(os.scandir(folder))
            except OSError:
                return
            folders=[]
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        if not entry.is_symlink():
                            folders.append((entry,linked or entry.is_junction()))
                        continue
                    if os.path.splitext(entry.name)[1].casefold() not in IMAGE_SUFFIXES:
                        continue
                    path=Path(entry.path)
                    # Links can point outside the library; only those need the slow resolve.
                    if (linked or entry.is_symlink()) and not path.resolve().is_relative_to(self.root):
                        continue
                    yield prefix+entry.name,path,entry.stat(follow_symlinks=entry.is_symlink())
                except OSError:
                    continue
            for entry,junction in folders:
                yield from scan(entry.path,prefix+entry.name+'/',junction)
        yield from scan(self.root,'',False)

    def _relative(self, path):
        source=PureWindowsPath(path)
        if source.is_absolute():
            for alias in self.share_roots:
                try:
                    return source.relative_to(alias).as_posix()
                except ValueError:
                    pass
            try:
                return Path(path).resolve().relative_to(self.root).as_posix()
            except ValueError:
                return None
        return source.as_posix() if '..' not in source.parts else None

    def _load_registers(self):
        lookup=defaultdict(list)
        for key,item in self.records.items():
            item.pop('documented_identities',None)
            lookup[key.casefold()].append(key)
        for path in self.root.rglob('*.json'):
            if not path.resolve().is_relative_to(self.root):
                continue
            try:
                raw=path.read_bytes()
                data=json.loads(raw)
            except (OSError,ValueError):
                continue
            provenance={'path':str(path),'sha256':sha256(raw).hexdigest()}
            self.registers.append(dict(provenance,kind='inventory_report' if isinstance(data,dict)
                and isinstance(data.get('results'),list) else 'unmapped_metadata'))
            if not isinstance(data,dict) or data.get('verified_image_integrity') is not True:
                continue
            for row in data.get('results',[]):
                if not isinstance(row,dict) or row.get('status')!='ok' or not all(
                    isinstance(row.get(k),str) and row[k] for k in ('manufacturer','name','article','file')):
                    continue
                rel=self._relative(row['file'])
                if not rel:
                    continue
                aliases=lookup[rel.casefold()]
                if rel not in self.records and len(aliases)==1:
                    rel=aliases[0]
                key=(exact_text(row['article']),exact_text(row['name']+', '+row['manufacturer']))
                proof=dict(relative=rel,source=provenance,expected_size=row.get('pixels'),
                    historical_sha256=(row.get('optimization') or {}).get('sha256'),
                    manufacturer=row['manufacturer'],description=row['name'],code=row['article'])
                if proof not in self.documented[key]:
                    self.documented[key].append(proof)
                    if rel in self.records:
                        self.records[rel].setdefault('documented_identities',[]).append(proof)

    def read_visual(self, paths):
        key=frozenset(paths)
        if key not in self.visual_cache:
            self.visual_cache[key]=visual(self.root,key)
        return dict(self.visual_cache[key])

    def explicit_visual(self, section, name, code, variant=()):
        matches=[row for row in (self.editorial_register or ()) if code and
                 row.get('section','materials')==section and
                 tuple(row.get('variant',()))==tuple(variant) and
                 exact_text(row['code'])==exact_text(code) and exact_text(row['name'])==exact_text(name)]
        if len(matches)!=1:
            return None
        proof=matches[0]
        result=self.read_visual({proof['relative']})
        if result['status']=='verified' and result['sha256']==proof['sha256']:
            method='verified_local_hardware_image' if section=='hardware' else 'verified_editorial_material_decor'
            return dict(result,method=method,proof=proof,scope='F01_editorial_only')
        return None

    def resolve(self, section, name, code, native_paths, variant=()):
        if section=='hardware' and name and not variant:
            def tokens(label):
                folded=unicodedata.normalize('NFKD',label.casefold())
                normalized=''.join(c for c in folded if not unicodedata.combining(c))
                normalized=normalized.replace('×','x').replace('х','x')
                return words(re.sub(r'(?<=\d)\s*x\s*(?=\d)',' x ',normalized))
            filename_words=tokens(name)
            code_words=tokens(code)
            eligible=[]
            for relative,record in self.records.items():
                p=Path(relative)
                if record['status']!='indexed' or exact_text(p.parts[0])!='texturi feronerie':
                    continue
                entry=tokens(p.stem)
                if entry==filename_words or (code_words and
                        entry in (code_words+filename_words,filename_words+code_words)):
                    eligible.append(relative)
            if len(eligible)==1:
                result=self.read_visual(eligible)
                if result['status']=='verified' and result['sha256']==self.records[eligible[0]]['sha256']:
                    return dict(result,method='verified_local_full_product_name',
                                association='editorial_only')
            elif len(eligible)>1:
                return dict(status='ambiguous_local_hardware',candidates=eligible)
        paths = {self._relative(path) or path for path in native_paths}
        direct=self.read_visual(paths) if paths else None
        if direct and direct['status']!='missing_file':
            if direct['status']=='verified':
                return dict(direct,method='native_path')
            return dict(direct,method='native_path',ranked_candidates=self.rank(name, code))
        candidates=sorted(self.by_stem.get(candidate_key(code),[])) if code else []
        proofs=self.documented[(exact_text(code),exact_text(name))] if section=='materials' and code else []
        if len(proofs)>1:
            return dict(status='ambiguous_documentary',candidates=candidates,proofs=proofs)
        if proofs:
            proof=proofs[0]
            result=self.read_visual({proof['relative']})
            if result['status']=='verified' and (result['size']!=proof['expected_size'] or
                    proof['historical_sha256'] and result['sha256']!=proof['historical_sha256']):
                result.pop('bytes',None)
                result['status']='documentary_file_mismatch'
            return dict(result,method='local_register_exact_identity',proof=proof,
                        historical_integrity='matched' if proof['historical_sha256'] and result['status']=='verified'
                        else 'unattested',native_assignment='not_confirmed')
        if code and self.editorial_register:
            matches = [row for row in self.editorial_register if
                       row.get('section','materials')==section and
                       tuple(row.get('variant',()))==tuple(variant) and
                       exact_text(row['code']) == exact_text(code) and
                       exact_text(row['name']) == exact_text(name)]
            if len(matches) > 1:
                return dict(status='ambiguous_editorial_register', proofs=matches)
            if matches:
                proof = matches[0]
                result = self.read_visual({proof['relative']})
                if result['status']=='verified' and result['sha256'] != proof['sha256']:
                    result.pop('bytes', None)
                    result['status']='documentary_file_mismatch'
                method='verified_local_hardware_image' if section=='hardware' else 'verified_editorial_material_decor'
                return dict(result, method=method, proof=proof,
                            scope='F01_editorial_only', native_assignment='not_confirmed',
                            previous_native=direct)
        ranked = self.rank(name, code)
        return dict(direct or {'status':'candidate_only' if candidates or ranked else 'no_verified_path'},
                    candidates=candidates, ranked_candidates=ranked)

    def rank(self, name, code):
        cache=None
        if self.rank_cache:
            if self.rank_signature is None:
                inventory=sorted((path,item.get('sha256'),item.get('status'),item.get('documented_identities'))
                                 for path,item in self.records.items())
                self.rank_signature=sha256(json.dumps(inventory,ensure_ascii=False).encode()).hexdigest()
            key=sha256(json.dumps([self.rank_signature,name,code],ensure_ascii=False).encode()).hexdigest()
            cache=Path(self.rank_cache)/f'{key}.json'
            try:
                saved=json.loads(cache.read_bytes())
                if isinstance(saved,list) and all(isinstance(row,dict) and isinstance(row.get('relative'),str) and
                      row.get('relative') in self.records and
                      row.get('sha256')==self.records[row['relative']].get('sha256') for row in saved):
                    return saved
            except (OSError,ValueError):
                pass
        if self.discovery is None:
            self.discovery = AssetCandidates(self.records)
        result=self.discovery.find(name,code)
        if cache:
            temporary=None
            try:
                cache.parent.mkdir(parents=True,exist_ok=True)
                with NamedTemporaryFile(mode='w',encoding='utf8',dir=cache.parent,delete=False) as stream:
                    temporary=Path(stream.name)
                    json.dump(result,stream,ensure_ascii=False)
                temporary.replace(cache)
            except OSError:
                pass
            finally:
                if temporary:
                    try:
                        temporary.unlink(missing_ok=True)
                    except OSError:
                        pass
        return result

def editorial_edge_decor(edge, panels):
    """Associate only the demonstrated BAZIS label convention for F01."""
    from decimal import Decimal
    code=edge['code']
    variant=edge['variant']
    if not code or len(variant)!=2 or not variant[0] or variant[1] is None or edge['thickness'] is None:
        return None,'edge_variant_or_code_unavailable'
    match=re.fullmatch(r'Cant\s+\S+\s+(.+)\s+(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*mm',
                       edge['name'],re.IGNORECASE)
    if not match:
        return None,'edge_label_convention_unconfirmed'
    decor,width,thick=match.groups()
    if (Decimal(width.replace(',','.'))!=Decimal(str(variant[1]))
            or Decimal(thick.replace(',','.'))!=Decimal(str(edge['thickness']))):
        return None,'edge_label_dimensions_conflict'
    coded=[p for p in panels if exact_text(p['code'])==exact_text(code)]
    matches=[]
    for p in coded:
        fields=p['name'].split(',')
        if len(fields)<4:
            continue
        if exact_text(fields[1])==exact_text(decor):
            matches.append((p,fields[-1].strip()))
    if not matches:
        return None,'no_exact_panel_decor_and_finish'
    if len({exact_text(maker) for _,maker in matches})!=1:
        return None,'ambiguous_decor_manufacturer'
    verified=[(p,maker) for p,maker in matches if p['visual']['status']=='verified']
    hashes={p['visual']['sha256'] for p,_ in verified}
    if len(hashes)!=1:
        return None,'no_unique_verified_panel_sample'
    p,maker=verified[0]
    return dict(p['visual'],method='verified_editorial_decor',scope='F01_editorial_only',
                decor_code=code,decor_description=decor,decor_manufacturer=maker,
                edge_manufacturer_status='not_demonstrated',panel_name=p['name'],
                match_evidence='literal code and full decor/finish label; native width and thickness verified'),None
