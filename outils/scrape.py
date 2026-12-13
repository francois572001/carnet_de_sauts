"""Read jump entries from the 'Carnet de sauts' app screen, via adb + uiautomator.

Read-only: it only taps list rows, scrolls, and presses Back. It aborts as soon
as anything unexpected shows up (dialog, other app, wrong jump opened).

Usage: python -I scrape.py OUT.json STOP_AT [MAX_NEW]
  Reads jumps from the top of the list (most recent) down to STOP_AT inclusive.
  OUT.json is updated after every jump, so the run can be resumed.
"""
import html, json, os, re, subprocess, sys, time

# ADB (Android platform-tools) dans outils/platform-tools/, à télécharger chez Google si absent
ADB = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'platform-tools', 'adb.exe')
PKG = 'org.skydiveapp'
NODE = re.compile(r'<node [^>]*>')
ATTR = re.compile(r'([\w-]+)="([^"]*)"')
BOUNDS = re.compile(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]')
LIST_TOP, LIST_BOTTOM = 377, 2196


class Abort(Exception):
    pass


def adb(*args):
    return subprocess.run([ADB, *args], capture_output=True).stdout.decode('utf8', 'replace')


def dump():
    for _ in range(3):
        out = adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
        if '<hierarchy' in out:
            break
        time.sleep(1)
    else:
        raise Abort('lecture de l\'écran impossible')
    nodes = []
    for n in NODE.findall(out):
        a = {k: html.unescape(v) for k, v in ATTR.findall(n)}
        a['id'] = a.get('resource-id', '').split('/')[-1]
        m = BOUNDS.match(a.get('bounds', ''))
        a['box'] = tuple(map(int, m.groups())) if m else (0, 0, 0, 0)
        nodes.append(a)
    return nodes


def check_app(nodes):
    pk = {n.get('package') for n in nodes if n.get('package')}
    if pk - {PKG, 'com.android.systemui'}:
        raise Abort('autre application à l\'écran : %s' % pk)
    if any(n['id'] in ('alertTitle', 'message', 'button1', 'button2') for n in nodes):
        raise Abort('une boîte de dialogue est apparue')


def ids(nodes):
    d = {}
    for n in nodes:
        if n['id'] and n['id'] not in d:
            d[n['id']] = n
    return d


def screen(nodes):
    d = ids(nodes)
    if 'LogEntryJumpNumberField' in d:
        return 'detail'
    if 'logEntryListView' in d:
        return 'list'
    return 'other'


def tap(x, y):
    adb('shell', 'input', 'tap', str(x), str(y))


def back():
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')


def swipe(x1, y1, x2, y2, ms=400):
    adb('shell', 'input', 'swipe', str(x1), str(y1), str(x2), str(y2), str(ms))


def wait_for(kind, timeout=8):
    t = time.time()
    while time.time() - t < timeout:
        nodes = dump()
        check_app(nodes)
        if screen(nodes) == kind:
            return nodes
        time.sleep(0.4)
    raise Abort('écran « %s » attendu, pas obtenu' % kind)


def list_rows(nodes):
    """Visible list rows: (jump number, tap point), fully on screen only."""
    rows = []
    for n in nodes:
        if n['id'] == 'logEntryView':
            x1, y1, x2, y2 = n['box']
            if y1 < LIST_TOP or y2 > LIST_BOTTOM - 10:
                continue
            nums = [m for m in nodes if m['id'] == 'LogEntryListItemJumpNumberField'
                    and y1 <= m['box'][1] and m['box'][3] <= y2]
            if nums and nums[0].get('text', '').strip().isdigit():
                rows.append((int(nums[0]['text']), (x1 + x2) // 2 - 200, (y1 + y2) // 2))
    return rows


FIELDS = {
    'LogEntryJumpNumberField': 'jump_number', 'LogEntryDateField': 'date_text',
    'LogEntryLocationField': 'location', 'LogEntryAircraftField': 'aircraft',
    'LogEntryGearField': 'gear', 'LogEntryTypeField': 'skydive_type',
    'LogEntryExitAltitudeField': 'exit_altitude', 'LogEntryDeploymentAltitudeField': 'deployment_altitude',
    'LogEntryFreefallTimeField': 'freefall_time', 'LogEntryDistanceToTargetField': 'distance_to_target',
    'LogEntryNotesField': 'notes', 'LogEntryExitAltitudeLabel': 'exit_altitude_label',
}


def read_detail(nodes, rec):
    d = ids(nodes)
    for rid, key in FIELDS.items():
        if rid in d and key not in rec:
            rec[key] = d[rid].get('text', '')
    if 'LogEntryCutawayField' in d and 'cutaway' not in rec:
        rec['cutaway'] = d['LogEntryCutawayField'].get('checked') == 'true'
    # anything else with text (images, signatures...) for later inspection
    extra = rec.setdefault('_other_texts', [])
    for n in nodes:
        t = n.get('text', '').strip()
        if t and n['id'] not in FIELDS and not n['id'].endswith('Label') and t not in extra:
            extra.append(t)
    imgs = [n for n in nodes if n.get('class', '').endswith('ImageView') and 'image' in n['id'].lower()]
    rec['_image_views'] = max(rec.get('_image_views', 0), len(imgs))


def read_jump(expected, x, y):
    tap(x, y)
    nodes = wait_for('detail')
    num = ids(nodes)['LogEntryJumpNumberField'].get('text', '').strip()
    if num != str(expected):
        back(); wait_for('list')
        raise Abort('saut %s ouvert au lieu de %s' % (num, expected))
    rec = {}
    read_detail(nodes, rec)
    # scroll down inside the form (from the left label column) to see images/signatures
    swipe(60, 1900, 60, 700)
    time.sleep(0.6)
    nodes = dump(); check_app(nodes)
    read_detail(nodes, rec)
    back()
    wait_for('list')
    return rec


def main():
    out, stop = sys.argv[1], int(sys.argv[2])
    max_new = int(sys.argv[3]) if len(sys.argv) > 3 else 10**6
    data = json.load(open(out, encoding='utf8')) if os.path.exists(out) else {}
    nodes = dump(); check_app(nodes)
    if screen(nodes) != 'list':
        raise Abort('ouvrez l\'onglet LISTE DES SAUTS avant de lancer')
    done_new, stale = 0, 0
    while True:
        rows = list_rows(nodes)
        progressed = False
        for num, x, y in rows:
            if num < stop or str(num) in data:
                continue
            rec = read_jump(num, x, y)
            data[str(num)] = rec
            json.dump(data, open(out + '.tmp', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
            os.replace(out + '.tmp', out)
            done_new += 1; progressed = True
            print('saut', num, '|', rec.get('date_text'), '|', rec.get('location'), flush=True)
            if done_new >= max_new:
                return
        if rows and min(r[0] for r in rows) <= stop:
            print('terminé : arrivé au saut', stop)
            return
        swipe(900, 1900, 900, 900, 600)
        time.sleep(0.8)
        nodes = wait_for('list')
        new_rows = list_rows(nodes)
        if [r[0] for r in new_rows] == [r[0] for r in rows] and not progressed:
            stale += 1
            if stale >= 3:
                print('fin de liste atteinte')
                return
        else:
            stale = 0


if __name__ == '__main__':
    try:
        main()
    except Abort as e:
        print('ARRÊT :', e)
        sys.exit(2)
