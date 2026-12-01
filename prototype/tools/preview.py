import json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, '..', 'js', 'floordata.js'), encoding='utf-8').read()
m = re.search(r'var G=(\{.*\});\nif', src, re.S)
G = json.loads(m.group(1))
tmp = os.path.join(os.environ['TEMP'], 'proto_v3')
os.makedirs(tmp, exist_ok=True)
FILL = {'casual': '#cfe8d0', 'orange': '#f8cf9c', 'lblue': '#bcd8ee', 'beige': '#dcdcc0', 'counter': '#58b848',
        'arrivals': '#e6ec98', 'bookx': '#cdb9dc', 'glass': '#aedfe6', 'news': '#78bfcd', 'solid': '#c8c8c8', 'wall': '#707080'}
for k, g in G.items():
    s = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d"><rect width="100%%" height="100%%" fill="#fff"/>' % (g['w'], g['h'], g['w'] // 1.4, g['h'] // 1.4)]
    s.append('<path d="%s" fill="#f4f4f4"/>' % g['footprint'])
    for n in ('casual', 'orange', 'lblue', 'beige', 'counter', 'arrivals', 'bookx', 'glass', 'news', 'solid', 'wall'):
        s.append('<path d="%s" fill="%s" fill-rule="evenodd"/>' % (g['layers'][n], FILL[n]))
    for r in g['rooms']:
        s.append('<path d="%s" fill="#3fa" fill-rule="evenodd"/>' % r['d'])
    for t in g['tables']:
        s.append('<rect x="%d" y="%d" width="%d" height="%d" rx="6" fill="#556"/>' % (t['x'], t['y'], t['w'], t['h']))
    for q in g['seats']:
        col = '#e33' if q['power'] else '#2c4'
        s.append('<rect x="%d" y="%d" width="30" height="30" rx="8" fill="%s"/>' % (q['x'] - 15, q['y'] - 15, '#fa0' if q['computer'] else col))
    for p in g['pois']:
        s.append('<circle cx="%d" cy="%d" r="16" fill="#08f"/>' % (p['x'], p['y']))
    for p in g['services']:
        s.append('<rect x="%d" y="%d" width="%d" height="%d" fill="#fc0"/>' % (p['x'], p['y'], p['w'], p['h']))
    s.append('</svg>')
    open(os.path.join(tmp, k + '.svg'), 'w').write(''.join(s))
print(tmp)
