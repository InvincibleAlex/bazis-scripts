import os
"""Visible export log and independent PDF worker; never accesses the BAZIS model."""
import sys
from pathlib import Path

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import argparse
import json
from pathlib import Path
import subprocess
import sys
import time
import threading
import re
from console_format import progress_line
from uuid import uuid4
from publication import Publication, check, journal_path, recover

class LiveConsole:
    def __init__(self):
        self.enabled=sys.stdout.isatty();self.lock=threading.RLock();self.done=threading.Event();self.thread=None;self.percent=0
        self.color=self.enabled
        if self.enabled and os.name=='nt':
            import ctypes
            from ctypes import wintypes
            kernel=ctypes.WinDLL('kernel32',use_last_error=True)
            kernel.GetStdHandle.restype=wintypes.HANDLE
            kernel.GetConsoleMode.argtypes=(wintypes.HANDLE,ctypes.POINTER(wintypes.DWORD))
            kernel.SetConsoleMode.argtypes=(wintypes.HANDLE,wintypes.DWORD)
            handle=kernel.GetStdHandle(-11)
            mode=wintypes.DWORD()
            self.color=bool(kernel.GetConsoleMode(handle,ctypes.byref(mode)) and kernel.SetConsoleMode(handle,mode.value|4))
    def update(self,message):
        stages={'Citire model:':5,'Feronerie ':10,'Placa ':10,'Citire terminata:':30,
            'Calcul nativ al gaurilor':35,'Calcul gauri terminat':45,'Pregatire date':50,
            'Date pregatite.':55,'Generare PDF':60,'Calcul ordine':65,'Desen:':70,
            'Inventar':73,'Pregătire placă':76,'Pasul':80,'Salvare raport':99,'TERMINAT |':100}
        for key,value in stages.items():
            if key in message:self.percent=max(self.percent,value)
        match=re.search(r'Finalizare pagina (\d+) / (\d+)',message)
        if match and int(match[2]):self.percent=max(self.percent,min(98,85+int(13*int(match[1])/int(match[2]))))
    def line(self,index):
        filled=self.percent//5
        return '['+'█'*filled+'░'*(20-filled)+f'] {self.percent}% ['+'|/-\\'[index%4]+']'
    def clear(self):
        if self.enabled:sys.stdout.write('\r'+' '*65+'\r');sys.stdout.flush()
    def write(self,message,end='\n',error=False):
        with self.lock:
            self.update(message)
            self.clear()
            for line in message.splitlines(keepends=True) or ['']:
                line=progress_line(line)
                if self.color and not error and ' | General | XML generat: ' in line:
                    line='\x1b[32m'+line.rstrip('\r\n')+'\x1b[0m'+line[len(line.rstrip('\r\n')):]
                print(line,end='',file=sys.stderr if error else sys.stdout,flush=True)
            print(end=end,file=sys.stderr if error else sys.stdout,flush=True)
    def start(self):
        if not self.enabled:return
        def animate():
            i=0
            while not self.done.wait(.15):
                with self.lock:
                    sys.stdout.write('\r'+self.line(i));sys.stdout.flush();i+=1
        self.thread=threading.Thread(target=animate,daemon=True);self.thread.start()
    def stop(self):
        self.done.set()
        if self.thread:self.thread.join(timeout=2)
        with self.lock:
            self.clear()
            if self.enabled and self.percent==100:print(self.line(0),flush=True)

def run_renderer(args,console):
    child=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',bufsize=1)
    def forward():
        for line in child.stderr:console.write(line.rstrip('\r\n'))
    reader=threading.Thread(target=forward,daemon=True);reader.start()
    output=child.stdout.read();code=child.wait();reader.join()
    child.stdout.close();child.stderr.close()
    return subprocess.CompletedProcess(args,code,output)

def record_native_stop(job, source, output, status):
    """Keep evidence of rejection before the renderer is ever started."""
    selection=Path(str(job)+'.output')
    if output is None and selection.is_file():
        output=Path(selection.read_text(encoding='utf8'))
    if output is None or journal_path(source).exists():
        return
    transaction=Publication(source,output)
    if status=='cancelled':
        transaction.cancel()
        return
    outcome=check('native/transfer','integrity_error','Lansatorul BAZIS a respins transferul',blocking=True)
    if source.is_file():
        from xml_reconciliation import fingerprint, receipt_path
        raw=source.read_bytes()
        try:
            report=json.loads(raw)
            inventory=report.get('_panel_inventory',{})
            if inventory.get('complete') is False:
                outcome=check('PAIC19-01','integrity_error','Inventarul nativ este incomplet',
                              blocking=True,evidence=inventory.get('counts'))
            else:
                receipt=json.loads(receipt_path(source).read_bytes())
                if (receipt.get('input_sha256')==fingerprint(raw) and receipt.get('eligible') is False
                        and receipt['reconciliation'].get('eligible') is False):
                    outcome=check('PAIC19-02','contradiction','Reconcilierea modelului cu XML a fost respinsă',
                                  blocking=True,evidence={'blocked_groups':sum(
                                      bool(g.get('blocking')) for g in receipt['reconciliation']['groups'])})
        except (OSError,ValueError,TypeError,AttributeError,KeyError):
            pass
    transaction.data['checks'].append(outcome)
    transaction.decide()
    transaction.fail(ValueError(outcome['reason']))


def cleanup_generated_xml(source, output, console):
    """Delete only the XML created and validated by this completed run."""
    try:
        manifest=json.loads(source.read_bytes()).get('_native_xml',{})
        if manifest.get('generated_in_run') is not True:
            return
        xml=output.parent.resolve() / output.with_suffix('.xml').name
        from native_xml import file_hash, file_identity
        if (Path(manifest['xml']) != xml or xml.is_symlink()
                or file_identity(xml.stat()) != manifest['xml_file_identity']
                or file_hash(xml) != manifest['xml_sha256']
                or file_identity(xml.stat()) != manifest['xml_file_identity']):
            console.write('XML pastrat: fisierul nu mai corespunde celui validat.')
            return
        xml.unlink()
        console.write('XML temporar sters: '+str(xml))
    except FileNotFoundError:
        return
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        console.write('PDF salvat; XML-ul nu a putut fi sters: '+str(error))


def run(job, source, output=None, *, wait_seconds=1800, no_paic_json=False):
    log=Path(str(job)+'.log');state=Path(str(job)+'.state');diagnostic=Path(str(job)+'.cote.json');offset=0
    console=LiveConsole();success=False
    native_timing=Path(str(job)+'.performance')
    try:
        console.write('BAZIS | Export cote\n');console.start()
        Path(str(job)+'.opened').write_text('ready',encoding='utf-8')
        deadline=time.monotonic()+wait_seconds
        while True:
            if log.exists():
                with log.open('r',encoding='utf-8') as stream:
                    stream.seek(offset);chunk=stream.read();offset=stream.tell()
                if chunk:console.write(chunk,end='')
            status=state.read_text(encoding='utf-8') if state.exists() else ''
            if status in ('ready','error','cancelled'):
                # The native reader finishes logging before publishing its state.
                if log.exists():
                    with log.open('r',encoding='utf-8') as stream:
                        stream.seek(offset);chunk=stream.read()
                    if chunk:console.write(chunk,end='')
                if status in ('cancelled','error'):
                    try:
                        record_native_stop(job,source,output,status)
                    except OSError as error:
                        console.write('PAIC19-11 | Jurnalul opririi native nu a putut fi salvat: '+str(error))
                    if status=='cancelled':
                        console.write('Export anulat.')
                        return 0
                    raise RuntimeError('Citirea modelului a esuat. Vezi mesajul BAZIS de mai sus.')
                break
            if time.monotonic()>deadline:raise TimeoutError('BAZIS nu a finalizat citirea modelului in 30 de minute.')
            time.sleep(.25)
        console.write('\nGenerare PDF in proces separat...')
        if output is None:output=Path(Path(str(job)+'.output').read_text(encoding='utf-8'))
        render_start=time.perf_counter()
        attempt_id=uuid4().hex
        if journal_path(source).exists():
            saved=recover(source,output)
            receipt={}
            recovered=True
        else:
            try:
                result=run_renderer([sys.executable,'-u',str(Path(__file__).with_name('export_dimensions.py')),
                    '--input',str(source),'--output',str(output),'--progress','--no-overwrite','--performance',
                    '--publication-id',attempt_id]+([] if Path(str(job)+'.selection').is_file() else ['--require-xml-receipt'])+(['--no-paic-json'] if no_paic_json else []),console)
            except OSError:
                result=None
            try:
                receipt=json.loads(result.stdout) if result is not None and result.returncode==0 else {}
            except ValueError:
                receipt={}
            recovered=not receipt
            if not recovered:
                if not isinstance(receipt,dict) or receipt.get('ok') is not True or receipt.get('pdf')!=str(output):
                    raise RuntimeError('PDF neconfirmat de renderer.')
                if any(type(receipt.get(k)) is not int or receipt[k]<n for k,n in (('panels',1),('holes',0),('pages',1))):
                    raise RuntimeError('Confirmarea rendererului contine valori invalide.')
                if not output.is_file() or not output.stat().st_size:
                    raise RuntimeError('Fisierul PDF lipseste sau este gol.')
            saved=recover(source,output,attempt_id)
            if recovered and saved is None and (result is None or result.returncode):
                detail='transport întrerupt' if result is None else f'cod {result.returncode}'
                raise RuntimeError(f'Generatorul PDF a esuat ({detail}). Vezi eroarea de mai sus.')
        render_elapsed=time.perf_counter()-render_start
        if not saved or saved['delivery']!='published':
            raise RuntimeError('PDF neconfirmat: '+(saved['delivery'] if saved else 'lipsește jurnalul obligatoriu'))
        if not recovered and (receipt.get('publication_id')!=saved['attempt_id'] or
                any(receipt[k]!=saved['result'][k] for k in ('panels','holes','pages'))):
            raise RuntimeError('PDF neconfirmat: răspunsul diferă de jurnalul de publicare.')
        panels,holes,pages=(saved['result'][k] for k in ('panels','holes','pages'))
        if recovered:
            console.write('PAIC19-11 | Publicarea a fost confirmată din jurnalul persistent.')
        console.write('PAIC19-11 | Validare tehnologică: '+{
            'validated':'confirmată','undetermined':'nedemonstrată integral','rejected':'respinsă'
        }[saved['technology']])
        console.write('\nTERMINAT | %s placi | %s gauri | %s pagini'%(panels,holes,pages))
        success=True
        console.write('PDF: '+str(output)+'\nModelul BAZIS nu a fost modificat.')
        if not no_paic_json and receipt.get('diagnostic_base') and isinstance(receipt.get('performance'),dict):
            timing=receipt['performance']
            try:
                native=json.loads(native_timing.read_text(encoding='utf8')) if native_timing.is_file() else {}
                timing['native']=native
                timing['renderer_subprocess_seconds']=round(render_elapsed,6)
                timing['renderer_launch_and_transport_residual_seconds']=round(max(0,render_elapsed-timing['renderer_seconds']),6)
                if 'BAZIS_total_ms' in native:
                    waits=native['asteptare_dialog_PDF_ms']+native['asteptare_dialoguri_XML_ms']
                    timing['user_dialog_seconds']=round(waits/1000,6)
                    timing['active_and_system_seconds']=round((native['BAZIS_total_ms']-waits)/1000+render_elapsed,6)
                timing.update(schema=1,pdf=str(output),pages=pages,panels=panels,holes=holes,
                              resolution='Timpi de perete. Etapele Python imbricate sunt incluzive și nu se însumează.')
                from diagnostic_reports import write_report
                target=write_report(Path(receipt['diagnostic_base']),'.PAIC-13.json',timing)
                console.write('PAIC-13 | Raport performanță: '+str(target))
            except (OSError,ValueError,KeyError,TypeError) as error:
                console.write('PAIC-13 | PDF salvat; raportul de performanță nu a fost publicat: '+str(error))
        cleanup_generated_xml(source,output,console)
        return 0
    except Exception as error:
        console.write('\nEROARE: '+str(error),error=True)
        return 1
    finally:
        console.stop()
        if success:
            files=[source,log,state,Path(str(job)+'.opened'),Path(str(job)+'.output'),diagnostic,
                   Path(str(job)+'.selection'),Path(str(job)+'.xml-context'),Path(str(job)+'.xml-receipt'),native_timing]
            for file in files:
                try:file.unlink(missing_ok=True)
                except OSError as error:console.write('Fisier auxiliar pastrat: '+str(file)+' | '+str(error))

def main():
    sys.stdout.reconfigure(encoding='utf-8');sys.stderr.reconfigure(encoding='utf-8')
    parser=argparse.ArgumentParser();parser.add_argument('--job',type=Path,required=True);parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path)
    parser.add_argument('--no-paic-json',action='store_true')
    args=parser.parse_args();return run(args.job,args.input,args.output,no_paic_json=args.no_paic_json)

if __name__=='__main__':sys.exit(main())
