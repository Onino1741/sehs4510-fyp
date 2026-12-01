"""Stage 1 of the map pipeline: classify the official CPCE floor-plan rasters
into semantic layers (walls, rooms, zones ...) with text / icons removed.

Output: label maps (numpy .npy) + coloured previews, consumed by build_map.py
"""
import os
import numpy as np
import cv2
from scipy import ndimage as ndi

TMP = os.path.join(os.environ['TEMP'], 'fp')
W = 2200

# class id -> (name, reference RGB)
CLASSES = [
    (0, 'bg', (255, 255, 255)),
    (1, 'wall', (156, 156, 156)),
    (2, 'solid', (204, 204, 204)),
    (3, 'room', (158, 195, 194)),
    (4, 'casual', (236, 243, 230)),
    (5, 'orange', (253, 213, 165)),
    (6, 'lblue', (212, 230, 241)),
    (7, 'beige', (224, 225, 205)),
    (8, 'yellow', (242, 200, 32)),
    (9, 'counter', (98, 188, 70)),
    (10, 'arrivals', (230, 236, 152)),
    (11, 'bookx', (206, 190, 218)),
    (12, 'glass', (176, 224, 230)),
    (13, 'news', (128, 194, 206)),
]
# text / icons that should be erased (not classes): near-black, blue circle icons
INK = [(0, 0, 0), (24, 24, 24), (96, 186, 234), (8, 134, 74)]

REF = np.array([c[2] for c in CLASSES], dtype=np.float32)


def classify(img, tol=22.0):
    a = img.astype(np.float32)
    h, w, _ = a.shape
    flat = a.reshape(-1, 3)
    best = np.zeros(flat.shape[0], dtype=np.int16)
    bestd = np.full(flat.shape[0], 1e9, dtype=np.float32)
    for i, ref in enumerate(REF):
        d = np.sqrt(((flat - ref) ** 2).sum(axis=1))
        m = d < bestd
        best[m] = i
        bestd[m] = d[m]
    lab = best.reshape(h, w)
    known = (bestd.reshape(h, w) < tol)
    return lab, known


def fill_unknown(lab, known):
    # nearest known pixel
    idx = ndi.distance_transform_edt(~known, return_distances=False, return_indices=True)
    return lab[idx[0], idx[1]]


def mode_filter(lab, k=5, n=14):
    # majority filter to clear anti-aliased fringes
    out = lab.copy()
    h, w = lab.shape
    votes = np.zeros((n, h, w), dtype=np.float32)
    for c in range(n):
        votes[c] = cv2.blur((lab == c).astype(np.float32), (k, k))
    return votes.argmax(axis=0).astype(lab.dtype)


PALETTE = {c[0]: c[2] for c in CLASSES}


def preview(lab):
    h, w = lab.shape
    out = np.zeros((h, w, 3), dtype=np.uint8)
    for k, v in PALETTE.items():
        out[lab == k] = v
    return out


def drop_small(lab, minarea):
    """Remove tiny connected components of every class (text fragments,
    anti-alias fringes) and let the surrounding class flow back in."""
    known = np.ones(lab.shape, dtype=bool)
    for c in range(len(CLASSES)):
        m = (lab == c).astype(np.uint8)
        n, cc, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=4)
        for i in range(1, n):
            if stats[i, cv2.CC_STAT_AREA] < minarea:
                known[cc == i] = False
    return fill_unknown(lab, known)


def run(key):
    img = cv2.cvtColor(cv2.imread(os.path.join(TMP, 'w_%s.png' % key)), cv2.COLOR_BGR2RGB)
    lab, known = classify(img, 16.0)
    lab = fill_unknown(lab, known)
    lab = mode_filter(lab, 5, len(CLASSES))
    for _ in range(3):
        lab = drop_small(lab, 900)
    lab = cv2.medianBlur(lab.astype(np.uint8), 7)
    np.save(os.path.join(TMP, 'lab_%s.npy' % key), lab.astype(np.uint8))
    cv2.imwrite(os.path.join(TMP, 'lab_%s.png' % key), cv2.cvtColor(preview(lab), cv2.COLOR_RGB2BGR))
    counts = {CLASSES[i][1]: int((lab == i).sum()) for i in range(len(CLASSES))}
    print(key, lab.shape, counts)


if __name__ == '__main__':
    for k in ('4F', '5F', '6F'):
        run(k)
