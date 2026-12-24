"""Offline command for the standalone Wireframe preview."""
import argparse
from hashlib import sha256
from datetime import datetime
import hashlib
import gzip
from time import perf_counter, time
from contextlib import nullcontext
import json
import shutil
import os
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))

from pypdf import PdfReader
from wf.capture import normalize
from wf.render import render
from wf.editorial import CapacityError
from wf.articles import (catalog, from_capture, public_report, apply_candidate_preview,
                         apply_commercial_specification, hardware_title, hide_connectors)


def project_header(source, today=None):
    """Header text 'Proiect <order>/<date>': BAZIS order number (code, else name) and export date."""
    order=source.get('order') if isinstance(source.get('order'),dict) else {}
    number=str(order.get('code') or '').strip() or str(order.get('name') or '').strip()
    date=(today or datetime.now()).strftime('%d.%m.%Y')
    return f'Proiect {number}/{date}' if number else f'Proiect {date}'


def console_event(message):
    log=os.environ.get('PAIC_WF_PROGRESS')
    if log:
        try:
            with open(log,'a',encoding='utf8') as stream:
                stream.write(datetime.now().astimezone().isoformat(timespec='milliseconds')+' PY '+message+'\n')
        except OSError:
            pass


SHEET_PREFIX=re.compile(r'^(F0\d):\s*(.*)$',re.S)
SHEET_SUFFIX=re.compile(r'^(Generarea planșei)\s+(F0\d)$')


def progress(message, sheet=None):
    """Console line '<sheet> | <text>', shown as 'HH:MM:SS | F1 | text'. Sheet: General, F1, F2, F3."""
    if sheet is None:
        if m:=SHEET_PREFIX.match(message):
            sheet,message=m[1],m[2]
        elif m:=SHEET_SUFFIX.match(message):
            message,sheet=m[1],m[2]
        else:
            sheet='General'
    sheet=re.sub(r'^F0(\d)$',r'F\1',sheet)
    console_event(f'PROGRES {sheet} | {message}')


def names(rows, key='name'):
    shown=', '.join(r.get(key) or r.get('code') or '?' for r in rows[:3])
    return shown+(' …' if len(rows)>3 else '')


HARDWARE_FILTER=ROOT/'resources'/'f01-feronerie-filtru.json'


def hide_hardware_connectors(evidence,xml,read_groups=None):
    """F1 hardware list without connectors (screws, dowels...): groups listed in the filter file."""
    try:
        rules=json.loads(HARDWARE_FILTER.read_text(encoding='utf-8-sig'))
    except (OSError,ValueError) as error:
        progress(f'Filtrul de feronerie nu a putut fi citit ({type(error).__name__}); se afișează toată feroneria','F01')
        return []
    if read_groups is None:
        from wf.bazis_thumbnails import read_hardware_groups as read_groups
    try:
        groups=read_groups(xml)
    except Exception as error:
        groups={}
        progress(f'Grupele din baza BAZIS nu au putut fi citite ({type(error).__name__}); '
                 'conectorii se ascund doar după cod','F01')
    hidden=hide_connectors(evidence,groups,rules)
    if hidden:
        shown=', '.join(row['name'] for row in hidden[:4])+(' …' if len(hidden)>4 else '')
        progress(f'{len(hidden)} conectori ascunși de pe F1 ({shown})','F01')
    return hidden


def commercial_summary(evidence):
    """Short outcome of the XML / model match, shown on the F01 lines."""
    rec=evidence.get('commercial_reconciliation') or {}
    rows=evidence.get('rows') or []
    hardware=[r for r in rows if r.get('kind')=='commercial']
    linked=sum(1 for r in hardware if r.get('native_refs'))
    profiles=sum(1 for r in rows if r.get('kind')=='profile_material' and r.get('document'))
    lines=[f'În XML: {len(hardware)} articole de feronerie ({linked} găsite și în model), {profiles} profile']
    native_only=rec.get('native_only') or []
    if native_only:
        lines.append(f'{len(native_only)} articole sunt în model, dar nu în XML, deci nu apar pe F1: {names(native_only)}')
    model_units=rec.get('model_unit_fallbacks') or []
    if model_units:
        lines.append(f'Unitate preluată din modelul BAZIS pentru {len(model_units)} poziții XML: {names(model_units)}')
    incomplete=rec.get('incomplete_xml') or []
    if incomplete:
        lines.append(f'{len(incomplete)} articole din XML fără unitate (buc./set) sau cantitate: {names(incomplete)}')
    return lines


def main():
    p=argparse.ArgumentParser()
    p.add_argument('capture',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('--sheets',nargs='+',choices=['01','02','03'],default=['01','03'])
    p.add_argument('--font',type=Path)
    p.add_argument('--native-fonts',action='store_true')
    p.add_argument('--native-picture',type=Path)
    p.add_argument('--commercial-xml',type=Path)
    p.add_argument('--texture-root',type=Path,default=os.environ.get('PAIC_WF_TEXTURE_ROOT'))
    p.add_argument('--debug-boxes',action='store_true')
    p.add_argument('--diagnostic',type=Path)
    p.add_argument('--trace',type=Path,help='Registru JSONL gzip cu proveniență per segment')
    p.add_argument('--f01-layout',choices=('editorial','compact','dense'))
    p.add_argument('--candidate-textures',type=Path)
    p.add_argument('--f01-type',choices=('A','B'))
    p.add_argument('--full-visual-diagnostic',action='store_true')
    p.add_argument('--library-index',type=Path,default=os.environ.get('PAIC_WF_LIBRARY_INDEX'))
    p.add_argument('--library-share',default=os.environ.get('PAIC_WF_LIBRARY_SHARE'))
    p.add_argument('--publish-local-cache',type=Path)
    p.add_argument('--f01-editorial-register',type=Path)
    p.add_argument('--logo',type=Path,help='Logo PNG/JPG pentru antetul paginilor')
    p.add_argument('--footer',type=Path,help='JSON cu textul subsolului (adresă, e-mail, site)')
    a=p.parse_args()
    if a.f01_editorial_register and ('01' not in a.sheets or not a.library_index):
        p.error('Registrul editorial necesită o rulare F01 cu index vizual')
    if a.full_visual_diagnostic and (a.sheets!=['01'] or a.candidate_textures or 'diagnostic' not in a.output.stem.casefold()):
        p.error('Simularea vizuala cere F01 distincta cu Diagnostic in nume')
    if a.candidate_textures and (a.sheets!=['01'] or 'previzualizare' not in a.output.stem.casefold()):
        p.error('Texturile candidate cer o previzualizare F01 distinctă cu Previzualizare în nume')
    job_start=perf_counter()
    if len(set(a.sheets))!=len(a.sheets) or a.output.suffix.lower()!='.pdf':
        p.error('Selectează foi distincte și o destinație PDF')
    destinations=[a.capture.resolve(),a.output.resolve()]
    if a.native_picture:
        if '02' not in a.sheets:
            p.error('Imaginea nativă cere selectarea F02.')
        destinations.append(a.native_picture.resolve())
    if a.f01_editorial_register:
        destinations.append(a.f01_editorial_register.resolve())
    for extra in (a.diagnostic,a.trace,a.library_index,a.publish_local_cache):
        if extra:destinations.append(extra.resolve())
    if len(set(destinations))!=len(destinations):
        p.error('Intrarea, PDF-ul și diagnosticul au căi distincte')
    if a.output.exists() or any(x and x.exists() for x in (a.diagnostic,a.trace)):
        raise FileExistsError('Destinația există deja')
    config=json.loads((ROOT/'resources/typography.json').read_text(encoding='utf-8-sig'))
    config['native_fonts']=a.native_fonts
    if a.f01_type:
        config['f01']['type_profile']=config['f01']['type_profiles'][a.f01_type]
    if a.full_visual_diagnostic:
        config['f01']['full_visuals']=True
    if a.f01_layout:
        config.setdefault('f01',{})['layout']=a.f01_layout
    if a.font:
        config['prototype']['file']=str(a.font.resolve())
    raw=a.capture.read_bytes()
    payload=json.loads(raw)
    progress('Validarea inventarului și a geometriei capturate')
    phase_start=perf_counter()
    source,objects=normalize(payload,picture_only=bool(a.native_picture and a.sheets==['02']))
    normalization=perf_counter()-phase_start
    logo=a.logo if a.logo and a.logo.is_file() else None
    if a.logo and not logo:
        progress(f'Logo-ul nu a fost găsit ({a.logo}); antetul apare fără logo')
    brand=dict(logo=logo,project=project_header(source))
    if a.footer:
        try:
            brand['footer']=json.loads(a.footer.read_text(encoding='utf-8-sig'))
        except (OSError,ValueError) as exc:
            progress(f'Subsolul nu a putut fi citit ({a.footer}): {type(exc).__name__}')
    progress('Antet: '+brand['project'])
    phase_start=perf_counter()
    evidence=None
    if '01' in a.sheets:
        progress('Procesarea materialelor, canturilor și feroneriei','F01')
        evidence=payload.get('article_evidence')
        if evidence is None and source.get('surface_contract'):
            evidence=from_capture(payload)
        if a.commercial_xml:
            if evidence is None or not payload.get('commercial_xml_sha256'):
                raise ValueError('Specificația nu este legată de captura nativă.')
            from wf.bazis_thumbnails import read_hardware_textures
            xml=a.commercial_xml.read_bytes()
            if sha256(xml).hexdigest()!=payload['commercial_xml_sha256']:
                raise ValueError('Amprenta specificației comerciale native diferă de captură.')
            xml_hash=payload['commercial_xml_sha256']
            if source.get('scope')=='selection':
                from wf.articles import restrict_commercial_xml
                xml=restrict_commercial_xml(xml,payload.get('commercial_xml_selection'))
                xml_hash=sha256(xml).hexdigest()
                progress('XML filtrat după modulele selectate','F01')
            if xml is not None:
                progress('Se citește XML-ul (feronerie și profile, cu cantitățile pe corpuri)','F01')
                try:
                    progress('Se caută pozele feroneriei în baza BAZIS','F01')
                    lookup_start=perf_counter()
                    thumbnails=read_hardware_textures(xml)
                    progress(f'{len(thumbnails)} poze găsite în baza BAZIS ({perf_counter()-lookup_start:.2f} s)','F01')
                except Exception:
                    progress('Pozele din baza BAZIS nu au putut fi citite','F01')
                    thumbnails={}
                scoped=source.get('scope')=='selection'
                evidence=apply_commercial_specification(evidence,xml,xml_hash,thumbnails=thumbnails,scoped=scoped, all_hardware=True)
                for line in commercial_summary(evidence):
                    progress(line,'F01')
                if evidence['commercial_reconciliation']['incomplete_xml']:
                    raise ValueError('F01: XML-ul conține articole de feronerie fără date comerciale complete.')
                hide_hardware_connectors(evidence,xml)
        elif evidence is not None and payload.get('commercial_xml_error'):
            evidence['commercial_reconciliation']=dict(error=payload['commercial_xml_error'])
            if source.get('scope') == 'selection':
                progress('Feroneria și numărul de piese sunt citite din obiectele selectate','F01')
            else:
                progress('Fără XML: feroneria vine doar din model, fără cantități','F01')
        if evidence is not None:
            from wf.bazis_thumbnails import read_edge_and_profile_textures
            try:
                edge_count, profile_count = read_edge_and_profile_textures(evidence['rows'])
                progress(f'BAZIS: {edge_count} texturi de cant si {profile_count} miniaturi de profil','F01')
            except Exception as exc:
                progress(f'Texturile canturilor si profilelor din baza BAZIS nu au putut fi citite ({type(exc).__name__})','F01')
        progress('Identificarea resurselor vizuale','F01')
    library=None
    library_stats=None
    if a.library_index and any(sheet in a.sheets for sheet in ('01','02')):
        if not a.texture_root:
            p.error('Indexul cere o radacina --texture-root')
        from wf.library_index import LibraryIndex
        editorial_register = None
        if a.f01_editorial_register:
            data = json.loads(a.f01_editorial_register.read_bytes())
            if data['schema'] != 'paic.wireframe.f01-decor/1':
                p.error('Schema registrului editorial este necunoscută')
            editorial_register = data['entries']
            for row in editorial_register:
                if any(not isinstance(row.get(key), str) or not row[key].strip()
                       for key in ('code', 'name', 'relative', 'sha256', 'evidence')):
                    p.error('Registrul editorial conține o intrare incompletă')
        library=LibraryIndex(a.texture_root,a.library_index,a.library_share,editorial_register,[])
        if a.publish_local_cache:
            library.rank_cache=a.publish_local_cache.parent/'asset-ranks-v1'
        library_stats=library.update()
        if a.publish_local_cache:
            # Per-run working index, with best-effort atomic local cache refresh.
            try:
                a.publish_local_cache.parent.mkdir(parents=True,exist_ok=True)
                with TemporaryDirectory(dir=a.publish_local_cache.parent) as folder:
                    stage=Path(folder)/'textures.json'
                    stage.write_bytes(a.library_index.read_bytes())
                    stage.replace(a.publish_local_cache)
            except OSError:
                progress('Indexul local de reutilizare nu a putut fi actualizat','F01')
    articles=catalog(evidence,a.texture_root,combine_panel_roles=True,library=library) if evidence is not None and '01' in a.sheets else None
    if articles is not None:
        articles['titles']={'hardware':hardware_title(articles)}
        hardware=articles['sections']['hardware']
        with_photo=sum(row['visual'].get('method')=='bazis_material_id_texture' for row in hardware)
        progress(f'{len(hardware)} rânduri de feronerie, {with_photo} cu poză din baza BAZIS','F01')
    progress('Randare planșe: '+', '.join(f'F{int(sheet)}' for sheet in a.sheets))
    if a.candidate_textures:
        preview=json.loads(a.candidate_textures.read_bytes())
        if articles is None or preview['capture_sha256']!=hashlib.sha256(raw).hexdigest():
            raise ValueError('Previzualizare: candidații nu aparțin capturii curente')
        apply_candidate_preview(articles,preview['candidates'],a.texture_root)
    catalog_seconds=perf_counter()-phase_start
    f02=None
    picture=None
    if a.native_picture:
        from wf.render import load_viewport_picture
        picture=load_viewport_picture(a.native_picture,payload.get('f02_picture'))
    elif '02' in a.sheets:
        from wf.materiality import prepare_native
        progress('F02: pregătirea fețelor și a texturilor din BAZIS')
        f02=prepare_native(payload,objects,a.texture_root)
        progress(f'F02: {len(f02[1])} triunghiuri pregătite pentru verificarea vizibilității')
    with TemporaryDirectory(dir=a.output.parent,prefix='.wf02-',ignore_cleanup_errors=True) as folder:
        candidate=Path(folder)/'staged.pdf'
        phase_start=perf_counter()
        with (gzip.open(a.trace,'xt',encoding='utf8',compresslevel=3) if a.trace else nullcontext()) as sink:
            if sink:
                sink.write(json.dumps(dict(schema='paic.wireframe.trace/1',source=source,
                    record=['sheet','view','xy_mm','style','contributors'],
                    contributor=['uid','captured_edge_index_or_native_ref','t_start','t_end','visibility','class']))+'\n')
            def trace(sheet,view,segment,category,refs):
                sink.write(json.dumps([sheet,view,segment,category,refs],separators=(',',':'))+'\n')
            try:
                box_report=render(candidate,source,objects,a.sheets,config,ROOT,a.debug_boxes,trace if sink else None,articles,f02,
                                  progress=progress,native_picture=picture,brand=brand)
            except CapacityError:
                if a.diagnostic and articles is not None:
                    run=payload.get('run_id')
                    run_suffix='.'+run if isinstance(run,str) and run.isascii() and run.replace('-','').isalnum() else ''
                    inventory_path=a.output.with_suffix(a.output.suffix+run_suffix+'.wf-inventory.json')
                    try:
                        with inventory_path.open('x',encoding='utf8') as report:
                            json.dump(dict(source=source,articles=public_report(articles)),report,
                                      ensure_ascii=False,indent=2)
                        progress('Inventar reținut: '+str(inventory_path),'F01')
                    except OSError:
                        pass
                raise
        rendering=perf_counter()-phase_start
        if f02:
            timing=f02[2]['timings']
            hidden=timing.get('triangles_without_visible_pixels',0)
            visible=timing.get('visible_triangles',0)
            textured=timing.get('visible_textured_triangles',0)
            progress(f'F02: {visible} triunghiuri vizibile, {hidden} fără pixeli vizibili, {textured} texturate')
        progress(f'Document PDF finalizat în {box_report[a.sheets[-1]]["pdf_save_seconds"]:.2f} s')
        installed_version=json.loads((ROOT/'runtime.json').read_text(encoding='utf-8-sig'))['version']
        receipt=dict(prototype=True,version=installed_version,debug=a.debug_boxes,source=source,run_id=payload.get('run_id'),
                     viewport_picture_api=payload.get('viewport_picture_api'),
                     f02_attempts=payload.get('f02_attempts'),
                     transfer_sha256=hashlib.sha256(raw).hexdigest(),font=config,
                     drawable=len(objects),inventory=objects.inventory,native_inventory=payload.get('native_inventory'),
                     articles=public_report(articles) if articles else None,library_stats=library_stats,meshes_by_uid=objects.mesh_diagnostics,pages=box_report,
                     native_timings_ms=payload.get('native_timings_ms'),
                     pdf_sha256=hashlib.sha256(candidate.read_bytes()).hexdigest(),timings=dict(normalizare_s=normalization,
                         catalog_s=catalog_seconds,randare_totala_s=rendering,procesare_inainte_publicare_s=perf_counter()-job_start))
        if a.capture.read_bytes()!=raw:
            raise ValueError('Captura s-a schimbat în cursul randării')
        diagnostic_created=False
        stage='Scrierea fișierelor'
        try:
            diag_context=(TemporaryDirectory(dir=a.diagnostic.parent,prefix='.wf-diagnostic-',ignore_cleanup_errors=True)
                          if a.diagnostic else nullcontext())
            with diag_context as diag_dir:
                encoded=None
                if diag_dir is not None:
                    stage='Serializarea diagnosticului JSON'
                    start=perf_counter()
                    progress(stage)
                    encoded=json.dumps(receipt,ensure_ascii=False,indent=2).encode('utf8')
                    progress(f'{stage}: {perf_counter()-start:.2f} s')
                stage='Scrierea fișierelor'
                start=perf_counter()
                progress(stage)
                with candidate.open('r+b') as stream:
                    os.fsync(stream.fileno())
                if diag_dir is not None:
                    staged=Path(diag_dir)/'diagnostic.json'
                    with staged.open('xb') as report:
                        report.write(encoded)
                        report.flush()
                        os.fsync(report.fileno())
                progress(f'{stage}: {perf_counter()-start:.2f} s')
                stage='Validarea fișierelor'
                start=perf_counter()
                progress(stage)
                if len(PdfReader(candidate).pages)!=len(box_report):
                    raise ValueError('PDF incomplet')
                if diag_dir is not None and staged.read_bytes()!=encoded:
                    raise ValueError('Diagnosticul scris diferă de conținutul serializat')
                progress(f'{stage}: {perf_counter()-start:.2f} s')
                stage='Publicarea la destinație'
                start=perf_counter()
                progress(stage)
                if diag_dir is not None:
                    publish(staged,a.diagnostic)
                    diagnostic_created=True
                publish(candidate,a.output)
                progress(f'{stage}: {perf_counter()-start:.2f} s')
        except Exception as error:
            if diagnostic_created:
                a.diagnostic.unlink()
            raise RuntimeError(f'{stage}: {error}') from error
    print(json.dumps(dict(output=str(a.output),sheets=a.sheets,drawable=len(objects)),ensure_ascii=True))
    progress(f'Export finalizat: {a.output}')
    progress(f'Timp renderer, inclusiv publicarea: {perf_counter()-job_start:.2f} s')
    started=os.environ.get('PAIC_WF_EXPORT_START_MS','')
    if started.isdecimal():
        progress(f'Timp total până la publicare: {max(0,time()-int(started)/1000):.2f} s')
    console_event('PUBLICARE_CONFIRMATA')


def publish(staged,target):
    """Copy the staged file next to the target, then rename it into place.

    The staging folder is private (Python's temporary folders get a restricted ACL); a renamed
    file would keep that ACL and, written by an elevated BAZIS, be unreadable for the user.
    A file created in the destination folder takes that folder's permissions instead."""
    temporary=target.with_name('.'+target.name+'.publish')
    try:
        with staged.open('rb') as source, temporary.open('xb') as copy:
            shutil.copyfileobj(source,copy,1024*1024)
            copy.flush()
            os.fsync(copy.fileno())
        if os.name=='nt':
            temporary.rename(target)  # fails if the target exists, as before
        else:
            os.link(temporary,target)
    finally:
        temporary.unlink(missing_ok=True)


if __name__=='__main__':
    try:
        if len(sys.argv)==3 and sys.argv[1]=='--inspect-picture':
            from wf.render import inspect_viewport_picture
            print(json.dumps(inspect_viewport_picture(Path(sys.argv[2]))[1],ensure_ascii=True))
        else:
            main()
    except CapacityError as error:
        raise SystemExit(str(error)) from None
