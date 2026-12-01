"""
Generate the two kinds of QR codes used by the two-stage process.

  Global Portal QR  -> <base>                (opens the booking portal / seat map)
  Individual Desk QR -> <base>?scan=<seatId>  (check-in for that desk)

Usage:  python tools/make_qr.py [BASE_URL]
Default BASE_URL is http://localhost:8080/student.html. Replace it with the real
address (e.g. the Firebase Hosting URL) before printing for a pilot.
Output: qr/portal.svg, qr/desk-<seatId>.svg and qr/print-sheet.html
"""
import json
import os
import subprocess
import sys

import segno

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = sys.argv[1] if len(sys.argv) > 1 else "https://fypprototype-28d39.web.app/student.html"
OUT = os.path.join(ROOT, "qr")
os.makedirs(OUT, exist_ok=True)

seats = json.loads(subprocess.check_output(["node", os.path.join(ROOT, "tools", "seats.js")], text=True))


def save(url, name):
    code = segno.make(url, error="m")
    code.save(os.path.join(OUT, name), scale=4, border=2)
    if name.endswith(".svg"):
        code.save(os.path.join(OUT, name[:-4] + ".png"), scale=4, border=2)


save(BASE, "portal.svg")
for s in seats:
    save("%s?scan=%s" % (BASE, s["id"]), "desk-%s.svg" % s["id"])

cells = []
for s in seats:
    cells.append(
        '<figure><img src="desk-%s.svg" alt="%s"><figcaption>%s<br><small>%s</small></figcaption></figure>'
        % (s["id"], s["id"], s["id"], s["zoneName"])
    )
html = (
    "<!DOCTYPE html><meta charset='utf-8'><title>QR print sheet</title>"
    "<style>body{font:13px Segoe UI,Arial;margin:16px}figure{display:inline-block;width:150px;margin:6px;"
    "text-align:center;border:1px solid #ccc;padding:6px;page-break-inside:avoid}img{width:120px}</style>"
    "<h2>Global Portal QR (booking)</h2><img src='portal.svg' style='width:180px'><p>%s</p>"
    "<h2>Individual Desk QR codes (check-in) - %d desks</h2>%s" % (BASE, len(seats), "".join(cells))
)
with open(os.path.join(OUT, "print-sheet.html"), "w", encoding="utf-8") as f:
    f.write(html)
print("Wrote portal + %d desk QR codes to %s" % (len(seats), OUT))
