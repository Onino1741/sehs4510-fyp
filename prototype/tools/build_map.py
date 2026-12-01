"""Stage 2: turn the cleaned label maps (seg.py) into vector floor geometry,
lay out tables / seats / study rooms, and emit js/floordata.js.

All dimensions are in 'plan units' = pixels of the 2200px-wide rasterisation
of the official CPCE plans, translated so the building bbox starts at (PAD,PAD).
"""
import os, json, math
import numpy as np
import cv2
from scipy import ndimage as ndi

TMP = os.path.join(os.environ['TEMP'], 'fp')
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'js', 'floordata.js')
D = 2200.0 / 1024.0          # display-coord (as read from thumbnails) -> raster px
PAD = 70
SEAT = 30                    # seat (chair) size
GAP = 6

CLS = {'bg': 0, 'wall': 1, 'solid': 2, 'room': 3, 'casual': 4, 'orange': 5, 'lblue': 6,
       'beige': 7, 'yellow': 8, 'counter': 9, 'arrivals': 10, 'bookx': 11, 'glass': 12, 'news': 13}

# ---- manual footprint polygons (display coords) ---------------------------
FOOT = {
    '4F': [(190, 22), (385, 22), (385, 143), (522, 143), (522, 22), (928, 22), (928, 445), (190, 445)],
    '5F': [(390, 40), (925, 40), (925, 592), (176, 592), (176, 345), (247, 345), (247, 275), (390, 275)],
    '6F': [(435, 47), (570, 47), (570, 130), (660, 130), (660, 172), (828, 172), (828, 47), (950, 47),
           (950, 342), (684, 342), (684, 926), (90, 926), (90, 641), (450, 641),
           (450, 653), (502, 653), (502, 310), (552, 310), (552, 222), (435, 222)],
}

ROOMS = {
    '4F': {1: (888, 238), 2: (888, 300), 3: (888, 390), 4: (815, 422), 5: (742, 422), 6: (720, 377),
           7: (720, 322), 8: (655, 240), 9: (573, 240), 10: (492, 395), 11: (415, 395),
           12: (328, 395), 13: (236, 395)},
    '5F': {},
    '6F': {14: (924, 203), 15: (924, 245), 16: (862, 305)},
}

POIS = {
    '4F': [('opac', 198, 317), ('charge', 621, 222), ('opac', 621, 256), ('lift', 330, 176),
           ('wc_m', 790, 58), ('wc_f', 875, 176), ('wc_acc', 769, 120), ('exit', 355, 122),
           ('exit', 850, 122), ('stairs', 640, 368)],
    '5F': [('charge', 410, 485), ('opac', 410, 515), ('charge', 817, 352), ('opac', 827, 425),
           ('selfcheck', 650, 578), ('copier', 668, 578), ('selfcheck', 350, 578),
           ('entrance', 190, 468), ('exit', 190, 528), ('stairs', 437, 500), ('stairs', 577, 500),
           ('wc_m', 743, 80), ('wc_f', 858, 245), ('wc_acc', 715, 165), ('exit', 825, 170),
           ('exit', 378, 563), ('desk', 305, 395)],
    '6F': [('photocopier', 445, 752), ('photocopier', 561, 752), ('charge', 570, 788), ('opac', 585, 788),
           ('lift', 535, 153), ('stairs', 710, 300), ('wc_m', 853, 70), ('wc_f', 915, 155),
           ('wc_f', 648, 825), ('wc_m', 585, 905), ('wc_acc', 840, 115), ('wc_acc', 573, 873),
           ('exit', 553, 115), ('exit', 193, 655), ('exit', 627, 858)],
}


def load(key):
    return np.load(os.path.join(TMP, 'lab_%s.npy' % key))


def poly_mask(shape, pts):
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [np.array([[x * D, y * D] for x, y in pts], np.int32)], 1)
    return m


def mask_to_path(mask, ox, oy, eps=1.6, minarea=40):
    cs, hier = cv2.findContours(mask.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    parts = []
    for c in cs:
        if abs(cv2.contourArea(c)) < minarea:
            continue
        a = cv2.approxPolyDP(c, eps, True).reshape(-1, 2)
        if len(a) < 3:
            continue
        parts.append('M' + 'L'.join('%d %d' % (p[0] - ox, p[1] - oy) for p in a) + 'Z')
    return ''.join(parts)


def components(mask, minarea):
    n, cc, stats, cen = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=4)
    out = []
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= minarea:
            x, y, w, h, a = stats[i]
            out.append(dict(id=i, mask=(cc == i), bbox=(x, y, w, h), area=int(a),
                            cx=float(cen[i][0]), cy=float(cen[i][1])))
    return out


def integral(mask):
    return cv2.integral(mask.astype(np.uint8))


def rect_full(ii, x, y, w, h):
    H, W = ii.shape[0] - 1, ii.shape[1] - 1
    if x < 0 or y < 0 or x + w > W or y + h > H:
        return False
    s = ii[y + h, x + w] - ii[y, x + w] - ii[y + h, x] + ii[y, x]
    return s == w * h


# ---- module geometry --------------------------------------------------------
def bench(n_per_side, sides, vertical):
    """Return (w, h, table(x,y,w,h), seats[(x,y,dir)]) in local coords, origin top-left, horizontal."""
    row_w = n_per_side * SEAT + (n_per_side - 1) * GAP
    tw = row_w + 8
    th = 30
    w = tw
    seats, tables = [], []
    y = 0
    if sides == 2:
        for i in range(n_per_side):
            seats.append((4 + i * (SEAT + GAP) + SEAT / 2, SEAT / 2, 's'))
        ty = SEAT + 4
        tables.append((0, ty, tw, th))
        for i in range(n_per_side):
            seats.append((4 + i * (SEAT + GAP) + SEAT / 2, ty + th + 4 + SEAT / 2, 'n'))
        h = ty + th + 4 + SEAT
    else:
        tables.append((0, 0, tw, 24))
        for i in range(n_per_side):
            seats.append((4 + i * (SEAT + GAP) + SEAT / 2, 24 + 4 + SEAT / 2, 'n'))
        h = 24 + 4 + SEAT
    if vertical:
        w, h = h, w
        tables = [(ty_, tx_, th_, tw_) for (tx_, ty_, tw_, th_) in tables]
        seats = [(sy, sx, {'s': 'e', 'n': 'w'}[d]) for (sx, sy, d) in seats]
    return w, h, tables, seats


def pack(zone_mask, shapemask_free, module, pitch, margin, solid_ok=None):
    """Greedy grid packing of one module type inside zone_mask. Returns list of placements (x,y)."""
    mw, mh = module[0], module[1]
    pw, ph = pitch
    free = cv2.erode(zone_mask.astype(np.uint8), np.ones((margin * 2 + 1, margin * 2 + 1), np.uint8))
    free = free & shapemask_free
    ii = integral(free)
    ys, xs = np.where(free > 0)
    if len(xs) == 0:
        return []
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    best = []
    for ox in range(0, pw, 10):
        for oy in range(0, ph, 10):
            cur = []
            y = y0 + oy
            while y + mh <= y1 + 1:
                x = x0 + ox
                while x + mw <= x1 + 1:
                    if rect_full(ii, x, y, mw, mh):
                        cur.append((x, y))
                    x += pw
                y += ph
            if len(cur) > len(best):
                best = cur
    return best


def fix_holes(lab):
    lab = lab.copy()
    for cname in ('casual', 'orange', 'lblue', 'beige', 'room'):
        m = lab == CLS[cname]
        filled = ndi.binary_fill_holes(m)
        holes = filled & ~m & (lab == CLS['bg'])
        lab[holes] = CLS[cname]
    return lab


def build_floor(key):
    lab = load(key)
    H, W = lab.shape
    lab = fix_holes(lab)
    foot = poly_mask(lab.shape, FOOT[key])
    xs, ys = np.where(foot > 0)[1], np.where(foot > 0)[0]
    ox, oy = int(xs.min()) - PAD, int(ys.min()) - PAD
    vw, vh = int(xs.max() - xs.min()) + 2 * PAD, int(ys.max() - ys.min()) + 2 * PAD
    clip = cv2.dilate(foot, np.ones((31, 31), np.uint8))

    def layer(name):
        return ((lab == CLS[name]) & (clip > 0)).astype(np.uint8)

    geo = dict(id=key, w=vw, h=vh)
    if key == '6F':
        # the Z-shaped floor is cut in two panels for the wide lobby screen (north / south)
        def cr(x0, y0, x1, y1, pad=64):
            return dict(x=int(x0 * D - ox - pad), y=int(y0 * D - oy - pad), w=int((x1 - x0) * D + 2 * pad),
                        h=int((y1 - y0) * D + 2 * pad))
        geo['crops'] = [cr(435, 47, 950, 470), cr(90, 495, 684, 926)]
    geo['footprint'] = mask_to_path(foot, ox, oy, eps=1.0)
    geo['layers'] = {}
    wl = layer('wall')
    thick = cv2.morphologyEx(wl, cv2.MORPH_OPEN, np.ones((27, 27), np.uint8))
    geo['layers']['mass'] = mask_to_path(thick, ox, oy, eps=1.3, minarea=200)
    geo['layers']['wall'] = mask_to_path(wl & (1 - thick), ox, oy, eps=1.3, minarea=30)
    for nme in ('solid', 'casual', 'orange', 'lblue', 'beige', 'counter', 'arrivals', 'bookx', 'glass', 'news'):
        m = layer(nme)
        if nme in ('wall',):
            m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        geo['layers'][nme] = mask_to_path(m, ox, oy, eps=1.3, minarea=30)

    wall = layer('wall') | layer('solid')
    solid_near = cv2.dilate(wall, np.ones((9, 9), np.uint8))
    d_wall = ndi.distance_transform_edt(1 - wall)

    # yellow service strips
    ycomps = components(layer('yellow'), 150)
    geo['services'] = [dict(x=int(c['bbox'][0] - ox), y=int(c['bbox'][1] - oy), w=int(c['bbox'][2]),
                            h=int(c['bbox'][3])) for c in ycomps]

    # ---- rooms
    rooms = []
    rc = components(layer('room'), 800)
    for num, (dx, dy) in sorted(ROOMS[key].items()):
        px, py = dx * D, dy * D
        best = min(rc, key=lambda c: (c['cx'] - px) ** 2 + (c['cy'] - py) ** 2)
        x, y, w, h = best['bbox']
        d = ((best['cx'] - px) ** 2 + (best['cy'] - py) ** 2) ** .5
        rooms.append(dict(n=num, id='ROOM-%s-%02d' % (key, num), x=int(x - ox), y=int(y - oy), w=int(w), h=int(h),
                          d=mask_to_path(best['mask'].astype(np.uint8), ox, oy, eps=1.4),
                          cx=int(best['cx'] - ox), cy=int(best['cy'] - oy), dist=int(d)))
        rc = [c for c in rc if c is not best]
    geo['rooms'] = rooms

    # ---- pods (6F: yellow block near top of south tower)
    geo['pods'] = []
    if key == '6F':
        px, py = 335 * D, 695 * D
        best = min(ycomps, key=lambda c: (c['cx'] - px) ** 2 + (c['cy'] - py) ** 2)
        x, y, w, h = best['bbox']
        geo['pods'].append(dict(id='POD-6F-01', x=int(x - ox), y=int(y - oy), w=int(w), h=int(h)))
        geo['services'] = [s for s in geo['services'] if not (abs(s['x'] - (x - ox)) < 4 and abs(s['y'] - (y - oy)) < 4)]

    # ---- zones
    zones, seats, tables = [], [], []
    spec = zone_specs(key)
    zcounters = {}
    for cname in ('casual', 'orange', 'lblue', 'beige'):
        for c in components(layer(cname), 6000):
            cxd, cyd = c['cx'] / D, c['cy'] / D
            z = spec(cname, cxd, cyd, c['area'])
            if z is None:
                continue
            zid, zname, cfg = z
            zd = dict(id=zid, name=zname, cls=cname, cx=int(c['cx'] - ox), cy=int(c['cy'] - oy),
                      bbox=[int(c['bbox'][0] - ox), int(c['bbox'][1] - oy), int(c['bbox'][2]), int(c['bbox'][3])],
                      d=mask_to_path(c['mask'].astype(np.uint8), ox, oy, eps=1.4),
                      seatable=cfg is not None)
            zones.append(zd)
            if cfg is None:
                continue
            free_other = (1 - cv2.dilate(layer('yellow'), np.ones((41, 41), np.uint8))).astype(np.uint8)
            mod = bench(cfg['n'], cfg['sides'], cfg['vertical'])
            gx, gy = cfg['gap']
            placed = pack(c['mask'], free_other, mod, (mod[0] + gx, mod[1] + gy), cfg.get('margin', 22))
            zs = []
            for (px_, py_) in placed:
                t = [(px_ + a, py_ + b, w_, h_) for (a, b, w_, h_) in mod[2]]
                s = [(px_ + a, py_ + b, d) for (a, b, d) in mod[3]]
                tables.extend(dict(x=int(a - ox), y=int(b - oy), w=int(w_), h=int(h_), z=zid) for (a, b, w_, h_) in t)
                zs.extend(s)
            zs.sort(key=lambda s: (round(s[1] / 60), s[0]))
            for i, (sx, sy, dr) in enumerate(zs):
                dist = float(d_wall[int(sy), int(sx)])
                power = dist < 62 and not cfg.get('computer', False)
                comp = cfg.get('computer', False)
                seats.append(dict(id='%s-%s-%02d' % (key, zid, i + 1), zone=zid, zoneName=zname,
                                  x=int(sx - ox), y=int(sy - oy), dir=dr,
                                  power=bool(power), computer=bool(comp), s=SEAT))
    geo['zones'] = zones
    geo['seats'] = seats
    geo['tables'] = tables
    geo['pois'] = [dict(t=t, x=int(x * D - ox), y=int(y * D - oy)) for (t, x, y) in POIS[key]]
    return geo


def zone_specs(key):
    B = lambda n, sides, vertical, gap=(26, 22), **k: dict(n=n, sides=sides, vertical=vertical, gap=gap, **k)
    if key == '4F':
        def f(cname, cx, cy, area):
            if cname != 'casual':
                return None
            if cx < 660:
                return ('CRW', 'Casual Reading Area (West)', B(3, 2, False, (30, 24), margin=12))
            if cy < 200 and 690 < cx < 770:
                return ('SRS', 'Study Room Strip', B(1, 1, True, (14, 14), margin=14))
            return ('CRE', 'Casual Reading Area (East)', B(2, 2, True, (24, 22), margin=11))
        return f
    if key == '5F':
        def f(cname, cx, cy, area):
            if cname == 'casual':
                return ('LC', 'Learning Commons', B(2, 2, False, (24, 22), margin=16))
            if cname == 'orange' and area > 40000:
                return ('IC', 'Information Commons', B(3, 2, False, (24, 22), margin=11, computer=True, allpower=True))
            if cname == 'orange':
                return ('NPR', 'Network Printing Room', None)
            return None
        return f

    def f(cname, cx, cy, area):
        if cname == 'beige':
            if cy < 330:
                return ('LC', 'North Tower Learning Commons', B(2, 2, False, (26, 22), margin=12))
            if cx < 220:
                return ('LNG', 'Lounge Area', B(2, 2, False, (26, 22), margin=12))
            return ('WB', 'Well-Being Area', B(2, 2, False, (24, 22), margin=11))
        if cname == 'orange':
            return ('IC', 'Information Commons', B(3, 2, False, (24, 22), margin=11, computer=True, allpower=True))
        if cname == 'lblue':
            if cx < 220 * 2.2 / 2.2 and False:
                return None
            if cy > 660:
                if cx < 400:
                    return ('CSW', 'Collaborative Study Area (West)', B(2, 2, False, (26, 22), margin=12))
                return ('CSE', 'Collaborative Study Area (East)', B(2, 2, False, (26, 22), margin=12))
            if cx < 555:
                return ('SSW', 'Self-Study Area (West)', B(2, 2, False, (24, 22), margin=11))
            return ('SSE', 'Self-Study Area', B(2, 2, False, (24, 22), margin=11))
        return None
    return f


def main():
    out = {}
    for key in ('4F', '5F', '6F'):
        g = build_floor(key)
        out[key] = g
        zc = {}
        for s in g['seats']:
            zc[s['zone']] = zc.get(s['zone'], 0) + 1
        print(key, g['w'], g['h'], 'seats', len(g['seats']), zc, 'rooms', [(r['n'], r['dist']) for r in g['rooms']],
              'zones', [(z['id'], z['name']) for z in g['zones']])
    js = '/* generated by tools/build_map.py - do not edit */\n(function(root){\nvar G=' + json.dumps(out, separators=(',', ':')) + ';\nif(typeof module!=="undefined"&&module.exports){module.exports=G;}else{root.FloorGeo=G;}\n})(typeof window!=="undefined"?window:this);\n'
    open(OUT, 'w', encoding='utf-8').write(js)
    print('wrote', OUT, len(js) // 1024, 'KB')


if __name__ == '__main__':
    main()





