import json
import os
from pathlib import Path, PureWindowsPath
import runpy
import socket
import xml.etree.ElementTree as ET


def read_hardware_textures(xml):
    ids=set()
    for item in ET.fromstring(xml).iter('ОсновнойМатериал'):
        key=item.findtext('ID','').strip()
        if key.isascii() and key.isdecimal() and item.findtext('ЕдИзм','').strip() in ('buc.','set'):
            ids.add(int(key))
    if not ids:
        return {}

    connection=open_database()
    matches={}
    try:
        cursor=connection.cursor()
        cursor.execute('SELECT MON$READ_ONLY FROM MON$TRANSACTIONS WHERE MON$TRANSACTION_ID=CURRENT_TRANSACTION')
        if cursor.fetchone()!=(1,):
            raise RuntimeError('Tranzacția BAZIS nu este doar în citire.')
        ordered=sorted(ids)
        for start in range(0,len(ordered),250):
            batch=ordered[start:start+250]
            # IDs are validated integers from the XML. Literal IDs avoid driver input metadata errors.
            sql_ids=','.join(str(material_id) for material_id in batch)
            cursor.execute('SELECT M.ID_M,M.NAME_MAT,T.NAME_TEXTURE FROM MATERIAL M JOIN PARAM_TEXTURE T'
                           ' ON T.ID_M=M.ID_M WHERE M.HAS_TEXTURE=1 AND M.ID_M IN ('+sql_ids+')')
            for material_id,name,filename in cursor.fetchall():
                path=PureWindowsPath((filename or '').strip())
                # Any picture path relative to the texture root, as set in BAZIS, is accepted.
                if (not name or path.anchor or '..' in path.parts or not path.name
                        or path.suffix.casefold() not in ('.jpg','.jpeg','.png','.bmp')):
                    continue
                matches.setdefault((str(material_id),name.strip()),set()).add(str(path))
    finally:
        connection.close()
    return {key:next(iter(paths)) for key,paths in matches.items() if len(paths)==1}


def hardware_ids(xml):
    """BAZIS material ids of the pieces (buc./set) listed in the XML specification."""
    ids=set()
    for item in ET.fromstring(xml).iter('ОсновнойМатериал'):
        key=item.findtext('ID','').strip()
        if key.isascii() and key.isdecimal() and item.findtext('ЕдИзм','').strip() in ('buc.','set'):
            ids.add(int(key))
    return ids


def read_hardware_groups(xml):
    """{material id: [its group, parent group, ... up to the root]} from the BAZIS material base."""
    ids=hardware_ids(xml)
    if not ids:
        return {}
    connection=open_database()
    try:
        cursor=connection.cursor()
        cursor.execute('SELECT MON$READ_ONLY FROM MON$TRANSACTIONS WHERE MON$TRANSACTION_ID=CURRENT_TRANSACTION')
        if cursor.fetchone()!=(1,):
            raise RuntimeError('Tranzacția BAZIS nu este doar în citire.')
        cursor.execute('SELECT ID_GRM, NAME_GROUP, ENTRY FROM GROUP_MATERIAL')
        tree={group:((name or '').strip(),parent) for group,name,parent in cursor.fetchall()}
        owners={}
        ordered=sorted(ids)
        for start in range(0,len(ordered),250):
            # IDs are validated integers from the XML.
            sql_ids=','.join(str(material_id) for material_id in ordered[start:start+250])
            cursor.execute('SELECT ID_M, ID_GRM FROM MATERIAL WHERE ID_M IN ('+sql_ids+')')
            owners.update(cursor.fetchall())
    finally:
        connection.close()
    result={}
    for material_id,group in owners.items():
        chain,seen=[],set()
        while group in tree and group not in seen:
            seen.add(group)
            name,group=tree[group]
            chain.append(name)
        result[str(material_id)]=chain
    return result


_settings=None


def server_address(host):
    """The driver connects by name very slowly (~15 s); the resolved IP connects at once."""
    try:
        return socket.gethostbyname(host)
    except (OSError,UnicodeError):
        return host


def database_settings():
    global _settings
    if _settings is None:
        configured=os.environ.get('PAIC_WF_MATERIAL_READER')
        if not configured and os.environ.get('PAIC_ROOT'):
            configured=Path(os.environ['PAIC_ROOT'])/'Scripts/Export Tabele/tools/read_material_designations.py'
        if not configured:
            raise RuntimeError('Configurează cititorul de materiale BAZIS.')
        reader=runpy.run_path(str(configured))
        config=json.loads((reader['ROOT']/'runtime.json').read_text(encoding='utf-8-sig'))['database']
        _settings=dict(config,address=server_address(config['server']),password=reader['password'])
    return _settings


def open_database():
    import firebirdsql
    from firebirdsql.consts import ISOLATION_LEVEL_READ_COMMITED_RO
    config=database_settings()
    options=dict(port=config['port'],database=config['database'],user=config.get('user','SYSDBA'),
        password=config['password'](),charset='UTF8',timeout=5,isolation_level=ISOLATION_LEVEL_READ_COMMITED_RO)
    try:
        return firebirdsql.connect(host=config['address'],**options)
    except Exception:
        if config['address']==config['server']:
            raise
        return firebirdsql.connect(host=config['server'],**options)


def read_edge_and_profile_textures(rows):
    edges = [row for row in rows if row.get('kind') == 'edge' and row.get('code')]
    profiles = [row for row in rows if row.get('kind') == 'profile_material' and row.get('code')]
    if not edges and not profiles:
        return 0, 0
    connection = open_database()
    count = 0
    try:
        cursor = connection.cursor()
        cursor.execute('SELECT MON$READ_ONLY FROM MON$TRANSACTIONS WHERE MON$TRANSACTION_ID=CURRENT_TRANSACTION')
        if cursor.fetchone() != (1,):
            raise RuntimeError('BAZIS transaction is not read-only')
        by_code = {}
        for code in sorted({row['code'] for row in edges}):
            cursor.execute('''SELECT M.ARTICLE, M.NAME_MAT, A.THICKNESS, A.LABEL_EDGE,
                                     CASE WHEN M.HAS_TEXTURE=1 THEN T.NAME_TEXTURE ELSE NULL END
                              FROM MATERIAL M JOIN MATERIAL_ADVANCE A ON A.ID_M=M.ID_M
                              LEFT JOIN PARAM_TEXTURE T ON T.ID_M=M.ID_M
                              WHERE M.ARTICLE=?''', (code,))
            by_code[code] = cursor.fetchall()
        for row in edges:
            sign = next(iter(row.get('variant') or ()), None)
            matches = [filename for code, name, thickness, label, filename in by_code[row['code']]
                       if code == row['code'] and name == row['name'] and thickness == row.get('thickness')
                       and (not sign or sign == label)]
            if matches and matches[0] and len(set(matches)) == 1:
                row['textures'] = [matches[0].strip()]
                count += 1
        profile_matches = {}
        for code in sorted({row['code'] for row in profiles}):
            cursor.execute('''SELECT M.ARTICLE, M.NAME_MAT, M.ID_M,
                                     CASE WHEN M.HAS_TEXTURE=1 THEN T.NAME_TEXTURE ELSE NULL END
                              FROM MATERIAL M LEFT JOIN PARAM_TEXTURE T ON T.ID_M=M.ID_M
                              WHERE M.ARTICLE=?''', (code,))
            for article, name, ident, filename in cursor.fetchall():
                profile_matches.setdefault((article, name), set()).add((ident, filename))
        profile_count = 0
        for row in profiles:
            matches = profile_matches.get((row['code'], row['name']), set())
            if len(matches) != 1:
                continue
            _, filename = next(iter(matches))
            if filename and filename.strip():
                row['bazis_thumbnail'] = filename.strip()
                profile_count += 1
        return count, profile_count
    finally:
        connection.close()
