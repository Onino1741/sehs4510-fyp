# CPCE Library seat prototype

For Dr. Hon-sun CHIU. This repository contains the prototype only. The final report is submitted separately.

## Open the live site

No installation is required.

| Page | Address | Who uses it |
| --- | --- | --- |
| Student (booking and check-in) | https://fypprototype-28d39.web.app | Students. The short address opens this page. |
| Lobby display | https://fypprototype-28d39.web.app/global.html | A screen in the library. No sign-in. |
| Staff console | https://fypprototype-28d39.web.app/admin.html | Staff. |

On a phone, the lobby and the staff console stack into one column. The floor buttons stay visible.

## Sign in

- Student page: a CPCE email, eight digits then S or A, at `@common.cpce-polyu.edu.hk`. The email must be verified before booking. The student ID is taken from the email.
- Staff page: username `admin`, password `admin`. This check is only in the browser. It is a prototype password, not a CPCE account.

Booking, check-in and Continue for one place use the same desk QR code (`?scan=<seat id>`).

## What to look at

- Green means available, grey means reserved or under verification, red means occupied. The symbols A, R, ? and a person repeat the colour.
- A peer report does not show the other student's email. The student using the seat has 10 minutes to press **I am still here**.
- The staff **Activity log** is marked **whole system**. It keeps student actions, staff actions and automatic releases. It records the student ID, not the email address.
- **Reset demo** clears bookings and returns the clock to the real time. **Add crowd** writes a simulated student onto every free place, so it should be used sparingly.

## Source code

The program is in the `prototype` folder: `student.html`, `global.html`, `admin.html`, `js/rules.js`, and `tools/peer-report-mailer.gs` (the email script). `README.md` inside that folder describes the rules and how to run the pages on this computer.
