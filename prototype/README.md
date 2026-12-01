# CPCE Library Study Space Prototype

Two separate 2D map interfaces built on the **same vector geometry traced from the official CPCE Library floor plans** (4/F, 5/F, 6/F, Jul 2026). The outer grey walls, the room / zone blocks and the service points of the official plan are kept; the text labels, legends and icon callouts are removed, and seat blocks are laid on top.

- `global.html` - lobby display. Dark background, glowing seat blocks (green / grey / red), study rooms shown as status tiles with their number, icon-only legend, floor rail with live free-seat counts, auto-rotating floors (`?rotate=0` to pin, `?floor=4F|5F|6F`). No descriptive text. 6/F is shown as a north panel and a south panel so seats stay large on a wide screen.
- `student.html` - phone booking page (also what a QR code opens). The map fills the screen; picking a seat opens a booking sheet with date and time. Public seats have no duration: the session is fixed at 2 hours and then resets, and the student still checks in with the desk QR. Study rooms keep a 30–120 minute duration. `?scan=<seatId>` opens that seat's sheet.
- `admin.html` - management console, academic light style. Zone labels, occupancy overview, zone breakdown, inspector (reserve / check in / release / force status), activity log, filters for **power seats** and **computer seats**, zoom and pan on the map. A public seat has no duration field.

`index.html` forwards to `student.html` (keeping the query string), so the portal QR and the desk QR both land on the student page. Admin stays at `admin.html`.

## Run

```bash
cd prototype
python -m http.server 8080
```

Open `http://localhost:8080/student.html` (phone booking), `http://localhost:8080/global.html` and `http://localhost:8080/admin.html`. Without a Firebase config the data stay in the browser and sync between its tabs; with a config (next section) every device shares one Cloud Firestore database.

## Firebase (Cloud Firestore)

`js/store.js` has two modes. **Local** (default): browser storage. **Cloud**: Cloud Firestore through the Web SDK (loaded from the Google CDN, no build step). The rules in `js/rules.js` are unchanged; the store only decides where the data live.

1. Create a project at <https://console.firebase.google.com>, add Cloud Firestore (production mode, any region), then *Project settings > Your apps > Web app* and copy the config.
2. Paste it into `js/firebase-config.js` (`window.CPCE_FIREBASE = { firebase: { apiKey, authDomain, projectId, appId, ... } }`).
3. Publish the security rules: `npx firebase-tools login`, `npx firebase-tools use --add` (choose the project), then `npx firebase-tools deploy --only firestore:rules`. The rules in `firestore.rules` are **prototype rules**: the `seats`, `bookings` and `meta` documents can be read and written by anyone with the address (the rules only check the shape of the data), while `students/{uid}` can be read and written only by the signed-in student and holds nothing but the email. Stricter, server-side rules (custom claims, Cloud Functions) are left for a real deployment.
4. Optional hosting so phones can open the pages over https: `npx firebase-tools deploy --only hosting`, then set `BASE` in `tools/make_qr.py` to the hosting address and run `python tools/make_qr.py` again so the desk QR codes point to it.

Current deployment: project `fypprototype-28d39`, pages at <https://fypprototype-28d39.web.app> (`student.html`, `admin.html`, `global.html`); the QR codes in `qr/` already point to it.

Data model: `seats/{id}` (`status`, `bookingId`, `rev`), `bookings/{id}` (all booking fields), `meta/clock` (`offsetMs`, the shared demo clock used by +10 min / +1 day / Reset).

How a change is saved: each device keeps a copy of the three collections through `onSnapshot`. A rule from `rules.js` runs on that copy, so the screen reacts at once. The changed documents are then saved with a Firestore transaction that first checks that every seat still has the `rev` the rule was based on. If another device changed the seat first, the transaction is refused, the device reloads the shared data, runs the rule again and shows the result (for example "This seat is not available."). Time-based releases (no-show, end of session) are written as plain batches by whichever page is open.

**Student ID:** like a real CPCE student number, 8 digits followed by S (SPEED student) or A (associate student), for example `24807084S`. Lower case is turned into upper case. In cloud mode the student signs up or signs in with a CPCE email (`<student ID>@common.cpce-polyu.edu.hk`) through Firebase Authentication and must open the verification link before booking; the student ID is read from the email. Without Firebase (`?local=1`) the ID is typed by hand.

## Peer reporting, reminders and email

- A student can report an occupied place (**Report unattended**). The place turns grey with `?` (verification), and the student using it gets an email with a link and the seat's QR code. Pressing **I am still here** within 10 minutes restores red; otherwise the place turns green. One open report per place; you cannot report your own place.
- Public seats send a reminder email in the last 15 minutes with the same seat QR code and a link. Pressing **Continue** starts another 2 hours automatically.
- The desk QR (`?scan=<seatId>`), the report email and the reminder email all open the same seat page, and a pop-up offers the action that fits the student (I am still here, Continue, Check in).
- Emails are sent by the Google Apps Script in `tools/peer-report-mailer.gs`. Create a script project, paste the file, set `SECRET` (the same value as `mail.secret` in `js/firebase-config.js`), deploy it as a web app (**Deploy > Manage deployments > New version** after every change), and put the web-app URL in `mail.url`.

Demo buttons on the admin page: **Reset demo** deletes every booking and makes all 300 places available (green) and sets the demo clock back to now. **Add crowd** fills free places with simulated students (grey = just booked, red = checked in) and leaves real bookings alone; press it again to add more. Open any page with `?crowd=1` to start with a crowd on a fresh browser (used for the report screenshots).

The admin page also has a **View** date and time, like the student page: pick a later day to see which places are booked then (grey), list the bookings of a place and cancel one, or reserve a study room for that time. Press **Now** to go back to live data.

Switches: `?local=1` forces local mode (used for the report screenshots); `?demo=<date-time>` sets the demo clock in local mode only; `?emulator=127.0.0.1:8081` uses the local Firestore emulator (`npx firebase-tools emulators:start --only firestore --project demo-cpce`, needs Java). A small badge at the bottom right shows `Live · Firebase`, `Connecting…` or an error. If the SDK cannot be loaded the pages fall back to local mode.

## Map pipeline (`tools/`)

1. `seg.py` - classifies the official plan rasters into semantic layers (walls, rooms, zones, service strips) and removes text / icons.
2. `build_map.py` - vectorises each layer to SVG paths, lays out tables and seats inside the zones, finds the study rooms (1-16) and the group study pod, adds facility points, and writes `js/floordata.js`.
3. `preview.py` - quick flat preview of the generated geometry.

Desk positions and the power / computer flags are **simulated placeholders**: CPCE does not publish per-desk data. Facility icons (charging stations, OPAC, copiers, Information Commons computers, toilets, lifts, stairs, exits) come from the official plans.

## Rules (`js/rules.js`, aligned with the CPCE group study room regulations)

- Status colours: green (available), grey (reserved / under verification), red (occupied).
- Study rooms (`ROOM-4F-01` ... `ROOM-6F-16`) and the pod (`POD-6F-01`): sessions start at 15 or 45 minutes past the hour and last 30, 60, 90 or 120 minutes; at most 2 sessions and 2 hours per student per day (counted together); one active booking per student.
- Study rooms and the pod can be booked for today and up to 2 library opening days ahead. Opening days are Monday to Saturday. Sundays are closed: the CPCE page lists Sunday study places on UG/F-2/F only. Public holidays and half-day holidays are not modelled; only the day of the week counts.
- Opening hours (term time): study rooms and the pod follow the counter hours, Mon-Fri 09:00-21:00 and Sat 10:00-17:00. A session must start and end inside them, so the duration menu only offers lengths that fit (for example only 30 min from 20:15). Open (public) seats follow the study-place hours, Mon-Sat 08:00-23:00 (the CPCE page names the 4/F self-study area; applied to all floors). The hours are shown at the top of the student page.
- Open seats cannot be booked in advance: they can only be taken now, while the study places are open. The session lasts 2 hours or until closing time, whichever is first, and cannot be continued after closing.
- A student can have only one active booking (today or a later day, any kind of place) at a time.
- Every resource has a desk QR code (`qr/desk-<id>.svg`, 300 files). The QR can be scanned from 15 minutes before the start. If it is not scanned within 10 minutes after the start, the booking is released and its whole length still counts toward the daily limit (no-show).
- A study room or pod booking can be cancelled only before its start time (no quota used). A public seat can be cancelled until check-in.
- Leaving early frees the seat at once, but the whole booked length still counts.
- Public seats: fixed 2-hour session starting now (any minute), no daily limit. After 2 hours the seat turns green. A reminder is emailed once in the last 15 minutes (and shown on screen). Pressing Continue in that window starts another 2 hours automatically; otherwise the same student can scan the desk QR again within 10 minutes to continue.

## Main files

- `js/floordata.js` - generated geometry (do not edit by hand)
- `js/floors.js` - resource catalogue derived from the geometry
- `js/mapview.js` + `css/map.css` - shared SVG renderer with dark and light themes
- `js/store.js` - data store with `subscribe` / `transact`: browser storage or Cloud Firestore; `js/firebase-config.js` holds the project settings; `firestore.rules` and `firebase.json` are the Firebase deployment files
- `js/global.js`, `css/global.css`, `js/admin.js`, `css/admin.css` - the two interfaces
- `tools/make_qr.py` - desk QR codes (`?scan=<seatId>`), uses `tools/seats.js`

## Test

```bash
node tests/rules.test.js
```

All 58 rule tests pass.

Demo clock: open any page with `?demo=2026-10-26T10:15` to start fresh demo data at that moment (for example to show the booking rules on a weekday when today is a Sunday). The admin page also has "+1 day" and fast-forward buttons.

