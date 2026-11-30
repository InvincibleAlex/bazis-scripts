"""PAIC publication verdict and recovery for a staged, immutable PDF."""
import hashlib
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import uuid4


def check(code, state, reason, *, blocking=False, required=True, evidence=None):
    return dict(code=code, state=state, reason=reason, blocking=blocking,
                required_for_production=required, evidence=evidence)


def journal_path(source):
    return Path(str(source)+'.publication.json')


def resolve_context(source, destination):
    return dict(input=str(Path(source).resolve()), destination=str(Path(destination).resolve()))


def write_record(path, state):
    with NamedTemporaryFile(mode='w', encoding='utf8', dir=path.parent, delete=False) as stream:
        tmp=Path(stream.name)
        try:
            json.dump(state,stream,ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            stream.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp,path)
    finally:
        tmp.unlink(missing_ok=True)


def pdf_identity(path):
    with Path(path).open('rb') as stream:
        before=os.fstat(stream.fileno())
        digest=hashlib.file_digest(stream,'sha256').hexdigest()
        after=os.fstat(stream.fileno())
    fields=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)
    if fields(before)!=fields(after) or fields(after)!=fields(Path(path).stat()):
        raise OSError('Fișierul verificat s-a schimbat în timpul citirii.')
    if not before.st_ino or not before.st_size:
        raise OSError('Identitatea fișierului PDF nu poate fi confirmată.')
    return dict(device=before.st_dev,file_id=before.st_ino,size=before.st_size,sha256=digest)


def sync_directory(path):
    if os.name!='nt':
        fd=os.open(path,os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


class Publication:
    def __init__(self, source, destination, run_id=None):
        self.path=journal_path(source)
        self.data=dict(schema=1,policy='PAIC19-11/v1',attempt_id=run_id or uuid4().hex,
                       **resolve_context(source,destination),checks=[],eligibility='pending',
                       technology='undetermined',delivery='pending',phase='validation')
        # Claim the transfer before writing anything. Another process owning the
        # same transfer cannot replace its evidence or publish on its behalf.
        with self.path.open('x',encoding='utf8') as stream:
            json.dump(self.data,stream,ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())

    def save(self):
        write_record(self.path,self.data)
        sync_directory(self.path.parent)

    def decide(self):
        checks=self.data['checks']
        blocked=any(c['blocking'] for c in checks)
        required=[c for c in checks if c['required_for_production']]
        complete=bool(required) and all(c['state']=='confirmed' for c in required)
        self.data.update(eligibility='blocked' if blocked else 'eligible',
                         technology='rejected' if any(c['required_for_production'] and
                             c['state'] in ('contradiction','integrity_error') for c in checks)
                         else 'validated' if complete else 'undetermined')
        return not blocked

    def cancel(self):
        self.data.update(delivery='cancelled',phase='confirmation')
        self.save()

    def fail(self, error):
        if self.data['delivery'] in ('committing','published'):
            return
        self.data['delivery']='rejected'
        self.data['failure']=dict(phase=self.data['phase'],message=str(error))
        self.save()

    def commit(self, staged, result, verify, *, expected=()):
        missing=set(expected)-{c['code'] for c in self.data['checks']}
        if missing:
            self.data['checks'].append(check('policy/coverage','integrity_error',
                'Verificări obligatorii lipsă',blocking=True,evidence=sorted(missing)))
        if not self.decide():
            raise ValueError('PAIC19-11: publicare blocată de verdictul comun.')
        self.data['phase']='publication'
        with staged.open('r+b') as stream:
            os.fsync(stream.fileno())
        self.data.update(pdf=pdf_identity(staged),result=result,delivery='committing')
        self.save()
        try:
            verify()
        except (OSError,ValueError):
            self.data['delivery']='pending'
            self.data['checks'].append(check('sources/precommit','integrity_error',
                'Sursele sau transferul nu mai corespund',blocking=True))
            self.decide()
            raise
        output=Path(self.data['destination'])
        try:
            if os.name=='nt':
                staged.rename(output)
            else:
                os.link(staged,output)
        except FileExistsError as error:
            self.data['delivery']='pending'
            raise FileExistsError(f'PDF-ul a apărut între timp. Alegeți o altă destinație: {output}') from error
        except OSError:
            # With some providers a reported failure can follow the actual rename.
            # Leave the persisted intent in place until file identity is checked.
            raise
        sync_directory(output.parent)
        self.data['delivery']='published'
        self.save()


def recover(source, destination, attempt_id=None):
    """Read-only recovery, including a crash after rename and before acknowledgement."""
    path=journal_path(source)
    if not path.is_file():
        return None
    data=json.loads(path.read_bytes())
    if (not isinstance(data,dict) or data.get('schema')!=1 or data.get('policy')!='PAIC19-11/v1' or
            any(data.get(k)!=v for k,v in resolve_context(source,destination).items()) or
            (attempt_id is not None and data.get('attempt_id')!=attempt_id)):
        raise ValueError('PAIC19-11: jurnalul nu corespunde rulării sau destinației.')
    if data.get('delivery') in ('committing','published'):
        counts=data.get('result',{})
        if (data.get('eligibility')!='eligible' or not isinstance(counts,dict) or
                any(type(counts.get(k)) is not int or counts[k]<n
                    for k,n in (('panels',1),('holes',0),('pages',1)))):
            raise ValueError('PAIC19-11: verdict sau bilanț de publicare invalid.')
        try:
            published=pdf_identity(destination)==data['pdf']
        except (OSError,KeyError):
            published=False
        data['delivery']='published' if published else 'uncertain'
    elif data.get('delivery')=='pending':
        data['delivery']='uncertain'
    return data
