"""Merge the 2025 XML export with jumps read from the phone screen.

Usage: python -I merge.py export.xml scraped.json OUT_DIR
Writes OUT_DIR/carnet.json (complete, names resolved), OUT_DIR/sauts.csv,
and prints a validation report (overlap jumps compared field by field).
"""
import csv, json, re, sys, uuid
import xml.etree.ElementTree as ET

NS = '{http://www.skydiving-logbook.org/logbook}'
MONTHS = {'janv.': 1, 'févr.': 2, 'mars': 3, 'avr.': 4, 'mai': 5, 'juin': 6, 'juil.': 7,
          'août': 8, 'sept.': 9, 'oct.': 10, 'nov.': 11, 'déc.': 12}


def txt(e, tag, default=None):
    c = e.find(NS + tag)
    return c.text if c is not None and c.text is not None else default


def num(s):
    if s is None or s == '':
        return None
    s = re.sub(r'[\s  ,.]', '', str(s))
    return int(s) if s.lstrip('-').isdigit() else None


def fr_date(s):
    m = re.match(r'(\d{1,2}) (\S+) (\d{4})', s.strip())
    if not m or m.group(2) not in MONTHS:
        raise ValueError('date illisible: %r' % s)
    return '%s-%02d-%02d' % (m.group(3), MONTHS[m.group(2)], int(m.group(1)))


def load_xml(path):
    root = ET.parse(path).getroot()
    def coll(section, item, fields):
        out = []
        for e in root.iter(NS + item):
            d = {'id': txt(e, 'id'), 'name': txt(e, 'name')}
            for f in fields:
                d[f] = txt(e, f)
            out.append(d)
        return out
    aircrafts = coll('aircrafts', 'aircraft', ['active', 'default', 'notes'])
    locations = coll('locations', 'location', ['active', 'home', 'notes'])
    types = coll('skydive_types', 'skydive_type', ['active', 'default', 'freefall_profile', 'notes'])
    rigs = []
    for e in root.iter(NS + 'rig'):
        if txt(e, 'name') is None:
            continue  # <rig> refs inside log entries are <rig_id>, so these are definitions
        r = {'id': txt(e, 'id'), 'name': txt(e, 'name'), 'active': txt(e, 'active'),
             'primary': txt(e, 'primary'), 'archived': txt(e, 'archived'), 'notes': txt(e, 'notes'),
             'components': [], 'reminders': []}
        for c in e.iter(NS + 'component'):
            r['components'].append({'name': txt(c, 'name'), 'serial_number': txt(c, 'serial_number'),
                                    'notes': txt(c, 'notes')})
        for c in e.iter(NS + 'reminder'):
            r['reminders'].append({k: txt(c, k) for k in ('name', 'last_completed_date', 'interval', 'interval_unit')})
        rigs.append(r)
    by = lambda lst: {x['id']: x['name'] for x in lst}
    A, L, T, R = by(aircrafts), by(locations), by(types), by(rigs)
    jumps = []
    for e in root.iter(NS + 'log_entry'):
        rig_ids = [r.text for r in e.iter(NS + 'rig_id')]
        imgs = [txt(i, 'image_file') for i in e.iter(NS + 'image')]
        jumps.append({
            'jump_number': int(txt(e, 'jump_number')), 'date': txt(e, 'date'),
            'location': L.get(txt(e, 'location_id')), 'aircraft': A.get(txt(e, 'aircraft_id')),
            'rigs': [R.get(i) for i in rig_ids if i in R], 'skydive_type': T.get(txt(e, 'skydive_type_id')),
            'exit_altitude': num(txt(e, 'exit_altitude')), 'deployment_altitude': num(txt(e, 'deployment_altitude')),
            'altitude_unit': txt(e, 'altitude_unit'), 'freefall_time': num(txt(e, 'freefall_time')),
            'distance_to_target': num(txt(e, 'distance_to_target')), 'cutaway': txt(e, 'cutaway') == 'true',
            'notes': txt(e, 'notes', ''), 'images': [i for i in imgs if i],
            'source': 'export_dropbox_2025-05-09',
        })
    hist = root.find(NS + 'logbook_history')
    history = {c.tag.replace(NS, ''): c.text for c in hist} if hist is not None else {}
    return dict(aircrafts=aircrafts, locations=locations, skydive_types=types, rigs=rigs,
                jumps=jumps, logbook_history=history)


def scraped_jump(r, rig_names):
    unit = 'Feet' if '(ft)' in r.get('exit_altitude_label', '') or '(pi' in r.get('exit_altitude_label', '') else 'Meters'
    gear = r.get('gear', '').strip()
    # the app joins several rigs with ", " ; names are taken exactly as displayed
    rigs = [g.strip() for g in gear.split(', ') if g.strip()]
    return {
        'jump_number': int(r['jump_number']), 'date': fr_date(r['date_text']),
        'location': r.get('location') or None, 'aircraft': r.get('aircraft') or None,
        'rigs': rigs, 'skydive_type': r.get('skydive_type') or None,
        'exit_altitude': num(r.get('exit_altitude')), 'deployment_altitude': num(r.get('deployment_altitude')),
        'altitude_unit': unit, 'freefall_time': num(r.get('freefall_time')),
        'distance_to_target': num(r.get('distance_to_target')), 'cutaway': bool(r.get('cutaway')),
        'notes': r.get('notes', ''), 'images': [], 'images_on_phone': r.get('_image_views', 0),
        'source': 'lecture_ecran_2026-11-15',
    }


def main():
    xml_path, scr_path, out_dir = sys.argv[1:4]
    data = load_xml(xml_path)
    scraped = json.load(open(scr_path, encoding='utf8'))
    rig_names = [r['name'] for r in data['rigs']]
    old = {j['jump_number']: j for j in data['jumps']}
    report, new = [], []
    # rigs renamed since the 2025 export: detected on the jumps present in both sources
    renames = {}
    for k, r in scraped.items():
        o = old.get(int(k))
        if o and len(o['rigs']) == 1:
            screen = scraped_jump(r, rig_names)['rigs']
            if len(screen) == 1 and screen[0] != o['rigs'][0].strip():
                renames[o['rigs'][0]] = screen[0]
    for a, b in renames.items():
        report.append('équipement renommé depuis 2025 : %r -> %r (appliqué à tout le carnet)' % (a, b))
        for rig in data['rigs']:
            if rig['name'] == a:
                rig['name'] = b
        for j in data['jumps']:
            j['rigs'] = [b if x == a else x for x in j['rigs']]
    rig_names = [r['name'] for r in data['rigs']]
    for k, r in sorted(scraped.items(), key=lambda kv: int(kv[0])):
        j = scraped_jump(r, rig_names)
        if j['jump_number'] in old:
            o = old[j['jump_number']]
            for f in ('date', 'location', 'aircraft', 'skydive_type', 'exit_altitude', 'deployment_altitude',
                      'freefall_time', 'distance_to_target', 'cutaway', 'notes', 'rigs'):
                a, b = o[f], j[f]
                if f == 'notes':
                    a, b = (a or '').strip(), (b or '').strip()
                if f in ('location', 'aircraft', 'skydive_type') and a and b:
                    a, b = a.strip(), b.strip()
                if f == 'rigs':
                    a, b = sorted(x.strip() for x in a), sorted(x.strip() for x in b)
                if a != b:
                    report.append('saut %d, %s : export=%r écran=%r -> version du téléphone retenue' % (j['jump_number'], f, a, b))
                    o[f] = j[f]  # the phone holds the current state
                    o['source'] += ' + corrigé_lecture_ecran'
        else:
            new.append(j)
    # register names that appear only in new jumps
    for key, coll in (('location', 'locations'), ('aircraft', 'aircrafts'), ('skydive_type', 'skydive_types')):
        known = {(x['name'] or '').strip() for x in data[coll]}
        for j in new:
            n = (j[key] or '').strip()
            if n and n not in known:
                data[coll].append({'id': str(uuid.uuid4()), 'name': n, 'active': 'true', 'added_from': 'lecture_ecran'})
                known.add(n)
    known = {r['name'].strip() for r in data['rigs']}
    for j in new:
        for n in j['rigs']:
            if n.strip() not in known:
                data['rigs'].append({'id': str(uuid.uuid4()), 'name': n, 'components': [], 'reminders': [],
                                     'added_from': 'lecture_ecran'})
                known.add(n.strip())
    data['jumps'] = sorted(data['jumps'] + new, key=lambda j: j['jump_number'])
    nums = [j['jump_number'] for j in data['jumps']]
    missing = sorted(set(range(1, max(nums) + 1)) - set(nums))
    dups = sorted({n for n in nums if nums.count(n) > 1})
    data['format'] = 'carnet-sauts/1'
    json.dump(data, open(out_dir + r'\carnet.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    cols = ['jump_number', 'date', 'location', 'aircraft', 'rigs', 'skydive_type', 'exit_altitude',
            'deployment_altitude', 'altitude_unit', 'freefall_time', 'distance_to_target', 'cutaway', 'notes', 'source']
    with open(out_dir + r'\sauts.csv', 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f, delimiter=';')
        w.writerow(cols)
        for j in data['jumps']:
            w.writerow([' + '.join(j[c]) if c == 'rigs' else ('oui' if j[c] else 'non') if c == 'cutaway' else j[c] for c in cols])
    print('sauts export 2025 :', len(old), '| lus à l\'écran :', len(scraped), '| nouveaux :', len(new))
    print('total :', len(data['jumps']), '| numéros manquants :', missing[:30], '| doublons :', dups)
    print('contrôle sur les sauts en commun :', 'aucune différence' if not report else '')
    for line in report:
        print('  ', line)


if __name__ == '__main__':
    main()
