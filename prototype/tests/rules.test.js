// Run with: node tests/rules.test.js
const assert = require('assert');
const R = require('../js/rules.js');

const MIN = 60000;
const T0 = new Date(2026, 9, 21, 10, 15, 0).getTime(); // 21 Oct 2026 10:15 (a valid room start: 15 past the hour)
const ids = ['A1', 'A2', 'A3', 'A4'];
function fresh() {
  const s = { seats: {}, bookings: {}, clockOffsetMs: 0 };
  ids.forEach(i => (s.seats[i] = { status: 'available', bookingId: null }));
  return s;
}
let passed = 0;
function t(name, fn) { fn(); passed++; console.log('ok  - ' + name); }

// ---------- booking length and start time (study rooms and the pod) ----------
t('booking shorter than 30 min is rejected', () => {
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 15, T0).code, 'BAD_DURATION');
});
t('booking longer than 120 min is rejected', () => {
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 150, T0).code, 'BAD_DURATION');
});
t('lengths must be 30, 60, 90 or 120 minutes (sessions stay on the :15 / :45 grid)', () => {
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 45, T0).code, 'BAD_DURATION');
  [30, 60, 90, 120].forEach(m => assert.ok(R.book(fresh(), 'U1', 'A1', m, T0).ok, m + ' min'));
});
t('a study room must start at 15 or 45 minutes past the hour', () => {
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, T0 + 5 * MIN).code, 'BAD_START');
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, T0 - 15 * MIN).code, 'BAD_START');
  assert.ok(R.book(fresh(), 'U1', 'A1', 60, T0 + 30 * MIN, { startAt: T0 + 30 * MIN }).ok);   // 10:45
});
t('the current slot can be taken for 10 minutes, then it is too late', () => {
  assert.ok(R.book(fresh(), 'U1', 'A1', 60, T0 + 9 * MIN, { startAt: T0 }).ok);
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, T0 + 10 * MIN, { startAt: T0 }).code, 'PAST');
});
t('defaultStart returns the current slot inside its grace period, otherwise the next one', () => {
  const at = (h, m) => new Date(2026, 9, 21, h, m, 0).getTime();
  assert.strictEqual(R.defaultStart(at(10, 20)), at(10, 15));
  assert.strictEqual(R.defaultStart(at(10, 26)), at(10, 45));
  assert.strictEqual(R.defaultStart(at(10, 50)), at(10, 45));
  assert.strictEqual(R.defaultStart(at(10, 5)), at(10, 15));
  assert.strictEqual(R.defaultStart(at(9, 50)), at(9, 45));
});

// ---------- booking, grace period, check-in ----------
t('30 min booking makes seat reserved (grey)', () => {
  const s = fresh();
  assert.ok(R.book(s, 'U1', 'A1', 30, T0).ok);
  assert.strictEqual(s.seats.A1.status, 'reserved');
  assert.strictEqual(R.colourOf(s.seats.A1.status), 'grey');
});
t('same seat cannot be booked twice', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 30, T0);
  assert.strictEqual(R.book(s, 'U2', 'A1', 30, T0).code, 'SEAT_UNAVAILABLE');
});
t('only one active booking per student', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 30, T0);
  assert.strictEqual(R.book(s, 'U1', 'A2', 30, T0).code, 'ALREADY_ACTIVE');
});
t('no check-in within 10 min releases seat (grey -> green)', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0);
  R.sweep(s, T0 + 9 * MIN + 59000);
  assert.strictEqual(s.seats.A1.status, 'reserved');
  R.sweep(s, T0 + 10 * MIN);
  assert.strictEqual(s.seats.A1.status, 'available');
  assert.strictEqual(R.colourOf(s.seats.A1.status), 'green');
});
t('check-in within grace makes seat occupied (red)', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0);
  assert.ok(R.checkIn(s, 'U1', 'A1', T0 + 5 * MIN).ok);
  assert.strictEqual(s.seats.A1.status, 'occupied');
  assert.strictEqual(R.colourOf('occupied'), 'red');
});
t('check-in after grace fails (NOT_BOOKED)', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0);
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', T0 + 11 * MIN).code, 'NOT_BOOKED');
});
t('scanning another desk is WRONG_SEAT', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0);
  assert.strictEqual(R.checkIn(s, 'U1', 'A2', T0 + MIN).code, 'WRONG_SEAT');
});
t('scanning a desk reserved by someone else is SEAT_TAKEN', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0);
  assert.strictEqual(R.checkIn(s, 'U2', 'A1', T0 + MIN).code, 'SEAT_TAKEN');
});
t('seat returns to green when booked time ends', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 30, T0);
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  R.sweep(s, T0 + 30 * MIN);
  assert.strictEqual(s.seats.A1.status, 'available');
});

// ---------- check-in 15 minutes before the start ----------
const LATER = T0 + 60 * MIN;      // 11:15
t('the desk QR can be scanned from 15 minutes before the start, not earlier', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0, { startAt: LATER });
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', LATER - 16 * MIN).code, 'TOO_EARLY');
  const r = R.checkIn(s, 'U1', 'A1', LATER - 15 * MIN);
  assert.ok(r.ok);
  assert.strictEqual(r.booking.status, 'checked_in');
  assert.strictEqual(s.seats.A1.status, 'occupied');
});
t('an early check-in is refused while the previous session still holds the seat', () => {
  const s = fresh();
  R.book(s, 'U2', 'A1', 60, T0);
  R.checkIn(s, 'U2', 'A1', T0 + MIN);                              // U2 uses 10:15-11:15
  R.book(s, 'U1', 'A1', 60, T0 + 2 * MIN, { startAt: LATER });     // U1 booked 11:15-12:15
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', LATER - 10 * MIN).code, 'SEAT_BUSY');
});
t('a back-to-back booking starts when the previous session ends', () => {
  const s = fresh();
  R.book(s, 'U2', 'A1', 60, T0);
  R.checkIn(s, 'U2', 'A1', T0 + MIN);
  R.book(s, 'U1', 'A1', 60, T0 + 2 * MIN, { startAt: LATER });
  R.sweep(s, LATER);                                                 // U2 ends at the same moment U1 starts
  assert.strictEqual(s.seats.A1.status, 'reserved');
  assert.ok(R.checkIn(s, 'U1', 'A1', LATER + MIN).ok);
});

// ---------- daily quota ----------
t('at most 2 study-room or pod sessions a day', () => {
  const s = fresh();
  assert.ok(R.book(s, 'U1', 'A1', 30, T0).ok);
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  R.sweep(s, T0 + 31 * MIN);                                          // first session done
  assert.ok(R.book(s, 'U1', 'A2', 30, T0 + 32 * MIN, { startAt: T0 + 30 * MIN }).ok);
  R.checkIn(s, 'U1', 'A2', T0 + 33 * MIN);
  R.sweep(s, T0 + 61 * MIN);                                          // second session done
  assert.strictEqual(R.usedSessionsToday(s, 'U1', T0 + 61 * MIN), 2);
  const r = R.book(s, 'U1', 'A3', 30, T0 + 62 * MIN, { startAt: T0 + 90 * MIN });
  assert.strictEqual(r.code, 'SESSION_LIMIT');
});
t('daily limit is 120 min in total', () => {
  const s = fresh();
  assert.ok(R.book(s, 'U1', 'A1', 90, T0).ok);
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  R.sweep(s, T0 + 91 * MIN);                                          // 90 min used
  const over = R.book(s, 'U1', 'A2', 60, T0 + 92 * MIN, { startAt: T0 + 90 * MIN });
  assert.strictEqual(over.code, 'DAILY_LIMIT');
  assert.strictEqual(R.usedMinutesToday(s, 'U1', T0 + 92 * MIN), 90);
  assert.ok(R.book(s, 'U1', 'A2', 30, T0 + 92 * MIN, { startAt: T0 + 90 * MIN }).ok);
});
t('public seats do not count as sessions', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 120, T0, { kind: 'seat' });
  assert.strictEqual(R.usedSessionsToday(s, 'U1', T0), 0);
});

// ---------- how far ahead, and which days ----------
const at = (mo, d, h, m) => new Date(2026, mo, d, h, m, 0).getTime();
t('a study room can be booked up to 2 library opening days ahead', () => {
  const now = at(9, 21, 10, 15);                                      // Wed 21 Oct
  assert.ok(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: at(9, 23, 10, 15) }).ok);          // Fri 23
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: at(9, 24, 10, 15) }).code, 'TOO_FAR');   // Sat 24
});
t('Sundays are closed and are skipped when counting opening days', () => {
  const now = at(9, 23, 10, 15);                                      // Fri 23 Oct
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: at(9, 25, 10, 15) }).code, 'CLOSED_DAY');
  assert.ok(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: at(9, 26, 10, 15) }).ok);          // Mon 26 = 2nd opening day
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: at(9, 27, 10, 15) }).code, 'TOO_FAR');
});
t('one active booking per student, whether it is for today or for a later day', () => {
  const s = fresh();
  const now = at(9, 21, 10, 15);                                      // Wed 21 Oct
  assert.ok(R.book(s, 'U1', 'A1', 60, now, { startAt: at(9, 23, 10, 15) }).ok);               // Fri 23
  assert.strictEqual(R.book(s, 'U1', 'A2', 60, now, { startAt: now + 60 * MIN }).code, 'ALREADY_ACTIVE');
  assert.strictEqual(R.book(s, 'U1', 'A2', 60, now, { startAt: at(9, 22, 10, 15) }).code, 'ALREADY_ACTIVE');
  assert.strictEqual(R.book(s, 'U1', 'A3', 120, now, { kind: 'seat' }).code, 'ALREADY_ACTIVE');
});

// ---------- opening hours ----------
t('opening hours: rooms and pod follow the counter hours, open seats the study-place hours', () => {
  const wed = at(9, 21, 12, 0), sat = at(9, 24, 12, 0), sun = at(9, 25, 12, 0);
  assert.strictEqual(R.hoursText(wed, 'room'), '09:00\u201321:00');
  assert.strictEqual(R.hoursText(sat, 'room'), '10:00\u201317:00');
  assert.strictEqual(R.hoursText(wed, 'seat'), '08:00\u201323:00');
  assert.strictEqual(R.hoursText(sat, 'seat'), '08:00\u201323:00');
  assert.strictEqual(R.hoursText(sun, 'room'), 'closed');
});
t('a study room session must start and end inside the opening hours (weekday)', () => {
  const now = at(9, 21, 7, 0);                                        // Wed 21 Oct, 07:00
  const day = (h, m) => at(9, 21, h, m);
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 30, now, { startAt: day(8, 45) }).code, 'OUTSIDE_HOURS');
  assert.ok(R.book(fresh(), 'U1', 'A1', 30, now, { startAt: day(9, 15) }).ok);
  assert.ok(R.book(fresh(), 'U1', 'A1', 30, now, { startAt: day(20, 15) }).ok);                // ends 20:45
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: day(20, 15) }).code, 'OUTSIDE_HOURS');
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 30, now, { startAt: day(20, 45) }).code, 'OUTSIDE_HOURS');
  assert.strictEqual(R.maxDuration(day(18, 15)), 120);
  assert.strictEqual(R.maxDuration(day(19, 45)), 60);
  assert.strictEqual(R.maxDuration(day(20, 15)), 30);
  assert.strictEqual(R.maxDuration(day(20, 45)), 0);
});
t('Saturday has shorter hours for rooms and the pod', () => {
  const now = at(9, 23, 8, 0);                                        // Fri 23 Oct
  const sat = (h, m) => at(9, 24, h, m);
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 30, now, { startAt: sat(9, 45) }).code, 'OUTSIDE_HOURS');
  assert.ok(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: sat(10, 15) }).ok);
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 60, now, { startAt: sat(16, 15) }).code, 'OUTSIDE_HOURS');
  assert.ok(R.book(fresh(), 'U1', 'A1', 30, now, { startAt: sat(16, 15) }).ok);
});
t('nextRoomSlot skips closed times and Sundays', () => {
  assert.strictEqual(R.nextRoomSlot(at(9, 25, 11, 15)), at(9, 26, 9, 15));                     // Sunday -> Monday 09:15
  assert.strictEqual(R.nextRoomSlot(at(9, 21, 20, 50)), at(9, 22, 9, 15));                     // too late today
  assert.strictEqual(R.nextRoomSlot(at(9, 23, 21, 30)), at(9, 24, 10, 15));                    // Saturday opens at 10:00
  assert.strictEqual(R.nextRoomSlot(at(9, 21, 6, 0)), at(9, 21, 9, 15));                       // before opening
  assert.strictEqual(R.nextRoomSlot(at(9, 21, 10, 20)), at(9, 21, 10, 15));                    // current slot still open
});
t('open seats: only now, never in advance', () => {
  const now = at(9, 21, 10, 15);
  assert.ok(R.book(fresh(), 'U1', 'A1', 120, now, { kind: 'seat' }).ok);
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 120, now, { kind: 'seat', startAt: now + 30 * MIN }).code, 'NOT_NOW');
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 120, now, { kind: 'seat', startAt: at(9, 22, 10, 15) }).code, 'NOT_NOW');
});
t('open seats follow the study-place hours: closed on Sunday and at night', () => {
  const sun = at(9, 25, 10, 15);
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 120, sun, { kind: 'seat' }).code, 'CLOSED_DAY');
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 120, at(9, 21, 7, 30), { kind: 'seat' }).code, 'OUTSIDE_HOURS');
  assert.strictEqual(R.book(fresh(), 'U1', 'A1', 120, at(9, 21, 23, 0), { kind: 'seat' }).code, 'OUTSIDE_HOURS');
  assert.ok(R.book(fresh(), 'U1', 'A1', 120, at(9, 21, 8, 0), { kind: 'seat' }).ok);
  assert.ok(R.book(fresh(), 'U1', 'A1', 120, at(9, 24, 17, 30), { kind: 'seat' }).ok);          // Saturday evening is open
});
t('an open-seat session ends at closing time and cannot be continued after closing', () => {
  const s = fresh();
  const start = at(9, 21, 22, 30);
  const b = R.book(s, 'U1', 'A1', 120, start, { kind: 'seat' }).booking;
  assert.strictEqual(b.endAt, at(9, 21, 23, 0));
  assert.strictEqual(b.durationMin, 30);
  R.checkIn(s, 'U1', 'A1', start + MIN);
  R.sweep(s, at(9, 21, 23, 0));
  assert.strictEqual(s.seats.A1.status, 'available');
  assert.ok(!R.canRenew(s, 'U1', 'A1', at(9, 21, 23, 2)));
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', at(9, 21, 23, 2)).code, 'OUTSIDE_HOURS');
});
t('a no-show forfeits the whole booked time from the daily quota', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 120, T0);
  R.sweep(s, T0 + 11 * MIN);
  assert.strictEqual(s.bookings[Object.keys(s.bookings)[0]].status, 'expired');
  assert.strictEqual(R.usedMinutesToday(s, 'U1', T0 + 11 * MIN), 120);
  assert.strictEqual(R.book(s, 'U1', 'A1', 30, T0 + 12 * MIN, { startAt: T0 + 30 * MIN }).code, 'DAILY_LIMIT');
});
t('a no-show on a later booking also forfeits the quota', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 60, T0, { startAt: LATER });
  R.sweep(s, LATER + 10 * MIN);
  assert.strictEqual(R.usedMinutesToday(s, 'U1', LATER + 10 * MIN), 60);
});
t('a study room booking can be cancelled before its start time and uses no quota', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 60, T0, { startAt: LATER }).booking;
  assert.ok(R.endBooking(s, 'U1', b.id, T0 + 20 * MIN).ok);
  assert.strictEqual(s.seats.A1.status, 'available');
  assert.strictEqual(R.usedMinutesToday(s, 'U1', LATER), 0);
  assert.strictEqual(R.usedSessionsToday(s, 'U1', LATER), 0);
});
t('a study room or pod booking cannot be cancelled once its start time has come', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 60, T0).booking;                    // starts now
  assert.strictEqual(R.endBooking(s, 'U1', b.id, T0 + MIN).code, 'TOO_LATE');
  assert.strictEqual(s.seats.A1.status, 'reserved');
  const s2 = fresh();
  const b2 = R.book(s2, 'U1', 'A1', 60, T0, { startAt: LATER }).booking;
  assert.strictEqual(R.endBooking(s2, 'U1', b2.id, LATER).code, 'TOO_LATE');   // reserved at the start moment
});
t('a public seat can still be cancelled before check-in', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 120, T0, { kind: 'seat' }).booking;
  assert.ok(R.endBooking(s, 'U1', b.id, T0 + MIN).ok);
  assert.strictEqual(s.seats.A1.status, 'available');
});
t('leaving early frees the seat but the whole booked time still counts', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 60, T0).booking;
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  assert.ok(R.endBooking(s, 'U1', b.id, T0 + 20 * MIN).ok);
  assert.strictEqual(s.seats.A1.status, 'available');
  assert.strictEqual(R.usedMinutesToday(s, 'U1', T0 + 20 * MIN), 60);
});
t('other students cannot cancel my booking', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 60, T0).booking;
  assert.strictEqual(R.endBooking(s, 'U2', b.id, T0).code, 'NOT_FOUND');
});

// ---------- public seats ----------
t('public seat ignores the chosen duration and turns green after 2 hours', () => {
  const s = fresh();
  const odd = T0 + 7 * MIN;                                           // public seats may start at any minute
  const b = R.book(s, 'U1', 'A1', 30, odd, { kind: 'seat' }).booking;
  assert.strictEqual(b.durationMin, 120);
  assert.strictEqual(s.seats.A1.status, 'reserved');
  R.checkIn(s, 'U1', 'A1', odd + MIN);
  R.sweep(s, odd + 119 * MIN);
  assert.strictEqual(s.seats.A1.status, 'occupied');
  R.sweep(s, odd + 120 * MIN);
  assert.strictEqual(s.seats.A1.status, 'available');
});
t('public seats do not use the daily cap', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 120, T0, { kind: 'seat' }).booking;
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  R.endBooking(s, 'U1', b.id, T0 + 119 * MIN);
  assert.strictEqual(R.usedMinutesToday(s, 'U1', T0 + 119 * MIN), 0);
  assert.ok(R.book(s, 'U1', 'A2', 120, T0 + 120 * MIN, { kind: 'seat' }).ok);
});
t('a reminder appears in the last 15 minutes of a public-seat session only', () => {
  const s = fresh();
  R.book(s, 'U1', 'A1', 120, T0, { kind: 'seat' });
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  assert.strictEqual(R.reminderOf(s, 'U1', T0 + 104 * MIN), null);
  assert.ok(R.reminderOf(s, 'U1', T0 + 105 * MIN));
  assert.strictEqual(R.reminderOf(s, 'U1', T0 + 120 * MIN), null);
  const s2 = fresh();
  R.book(s2, 'U1', 'A1', 60, T0);
  R.checkIn(s2, 'U1', 'A1', T0 + MIN);
  assert.strictEqual(R.reminderOf(s2, 'U1', T0 + 50 * MIN), null);     // rooms get no reminder
});
function endedSeatSession() {
  const s = fresh();
  R.book(s, 'U1', 'A1', 120, T0, { kind: 'seat' });
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  R.sweep(s, T0 + 120 * MIN);                                          // 2 hours are over, seat is green
  return s;
}
t('after 2 hours the same student can scan again to continue for another 2 hours', () => {
  const s = endedSeatSession();
  assert.strictEqual(s.seats.A1.status, 'available');
  assert.ok(R.canRenew(s, 'U1', 'A1', T0 + 125 * MIN));
  const r = R.checkIn(s, 'U1', 'A1', T0 + 125 * MIN);
  assert.ok(r.ok && r.renewed);
  assert.strictEqual(s.seats.A1.status, 'occupied');
  assert.strictEqual(r.booking.endAt, T0 + 245 * MIN);
  assert.strictEqual(R.usedMinutesToday(s, 'U1', T0 + 125 * MIN), 0);
});
t('the continue window closes after 10 minutes and is for the same student only', () => {
  const s = endedSeatSession();
  assert.strictEqual(R.checkIn(s, 'U2', 'A1', T0 + 121 * MIN).code, 'NOT_BOOKED');
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', T0 + 131 * MIN).code, 'NOT_BOOKED');
});
t('a seat that someone has booked next cannot be continued', () => {
  const s = endedSeatSession();
  R.book(s, 'U2', 'A1', 120, T0 + 121 * MIN, { kind: 'seat' });              // someone takes the free seat first
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', T0 + 125 * MIN).code, 'SEAT_TAKEN');
});
t('a student who left early cannot use the continue option', () => {
  const s = fresh();
  const b = R.book(s, 'U1', 'A1', 120, T0, { kind: 'seat' }).booking;
  R.checkIn(s, 'U1', 'A1', T0 + MIN);
  R.endBooking(s, 'U1', b.id, T0 + 60 * MIN);
  assert.strictEqual(R.checkIn(s, 'U1', 'A1', T0 + 61 * MIN).code, 'NOT_BOOKED');
});

// ---------- later bookings and demo data ----------
t('a future booking leaves the live seat green until it starts', () => {
  const s = fresh();
  const start = T0 + 3 * 60 * MIN;
  const b = R.book(s, 'U1', 'A1', 60, T0, { startAt: start }).booking;
  assert.strictEqual(b.status, 'upcoming');
  assert.strictEqual(s.seats.A1.status, 'available');
  R.sweep(s, start);
  assert.strictEqual(s.seats.A1.status, 'reserved');
  R.sweep(s, start + 10 * MIN);
  assert.strictEqual(s.seats.A1.status, 'available');
});
t('overlapping slot is rejected, a later one is free', () => {
  const s = fresh();
  assert.ok(R.book(s, 'U1', 'A1', 60, T0, { startAt: T0 + 60 * MIN }).ok);
  assert.strictEqual(R.book(s, 'U2', 'A1', 60, T0, { startAt: T0 + 90 * MIN }).code, 'SEAT_UNAVAILABLE');
  assert.ok(R.book(s, 'U2', 'A1', 60, T0, { startAt: T0 + 120 * MIN }).ok);
});
t('seeded demo data is consistent and repeatable', () => {
  const many = []; for (let i = 0; i < 100; i++) many.push('S' + i);
  const a = R.seed(many, T0, 7), b = R.seed(many, T0, 7);
  assert.deepStrictEqual(a, b);
  const c = R.counts(a, many);
  assert.strictEqual(c.available + c.reserved + c.occupied, 100);
  assert.ok(c.occupied > 15 && c.reserved > 3 && c.available > 30);
  Object.keys(a.bookings).forEach(id => {
    const bk = a.bookings[id];
    assert.ok(bk.durationMin >= 30 && bk.durationMin <= 120, 'duration ' + bk.durationMin);
    assert.ok(bk.endAt > T0 || bk.status === 'reserved');
  });
});
t('the simulated crowd is empty while the library is closed', () => {
  const many = []; for (let i = 0; i < 50; i++) many.push('S' + i);
  const c = R.counts(R.seed(many, at(9, 25, 11, 15), 7), many);        // Sunday
  assert.strictEqual(c.available, 50);
});

t('the simulated crowd can be switched off, so only real bookings appear', () => {
  const many = []; for (let i = 0; i < 50; i++) many.push('S' + i);
  const now = at(9, 26, 10, 15);                                       // Monday, open
  assert.ok(R.counts(R.seed(many, now, 7), many).available < 50);      // default: some simulated students
  const off = R.seed(many, now, 7, false);
  assert.strictEqual(R.counts(off, many).available, 50);
  assert.strictEqual(Object.keys(off.bookings).length, 0);
});

t('Add crowd fills only free places and keeps real bookings', () => {
  const many = []; for (let i = 0; i < 60; i++) many.push('S' + i);
  const now = at(9, 26, 10, 15);
  const s = R.seed(many, now, 3, false);
  const mine = R.book(s, '2222', 'S5', 120, now, { kind: 'seat', startAt: now });
  assert.ok(mine.ok);
  const n1 = R.addCrowd(s, many, now, 11);
  assert.ok(n1 > 10 && n1 < 60);
  assert.strictEqual(s.seats.S5.bookingId, mine.booking.id);            // the real booking is untouched
  assert.strictEqual(s.bookings[mine.booking.id].studentId, '2222');
  const c = R.counts(s, many);
  assert.ok(c.available > 0 && c.reserved > 0 && c.occupied > 0);        // green, grey and red all appear
  const n2 = R.addCrowd(s, many, now, 12);                                // pressing again adds to the free places only
  assert.ok(n2 >= 0);
  const ids = Object.keys(s.bookings), seen = {};
  ids.forEach(id => { assert.ok(!seen[id]); seen[id] = 1; assert.strictEqual(s.bookings[id].id, id); });
  many.forEach(id => {                                                    // every seat points at a booking that points back
    const b = s.seats[id].bookingId;
    if (b) assert.strictEqual(s.bookings[b].seatId, id);
  });
});

// ---------- student number format ----------
t('a student ID is 8 digits followed by S or A', () => {
  ['24807084S', '24807084A', '12345678S'].forEach(id => assert.ok(R.validStudentId(id), id));
  ['2222', '24807084', '24807084X', '2480708S', '248070845S', '24807084s', 'S24807084', '', ' 24807084S', null, undefined]
    .forEach(id => assert.ok(!R.validStudentId(id), String(id)));
});

// ---------- peer report ----------
function occupy(owner, seat) {
  const s = fresh();
  assert.ok(R.book(s, owner, seat, 120, T0, { kind: 'seat' }).ok);
  assert.ok(R.checkIn(s, owner, seat, T0).ok);
  return s;
}
t('only the student using a place can be reported, and only once', () => {
  const owner = '24807084S', other = '24807085S';
  const s = occupy(owner, 'A1');
  assert.strictEqual(R.fileReport(s, owner, 'A1', T0 + MIN).code, 'OWN_SEAT');
  assert.strictEqual(R.fileReport(fresh(), other, 'A1', T0).code, 'NOT_OCCUPIED');
  const filed = R.fileReport(s, other, 'A1', T0 + MIN);
  assert.ok(filed.ok);
  assert.strictEqual(s.seats.A1.status, 'verification');
  assert.strictEqual(filed.email, '24807084s@common.cpce-polyu.edu.hk');
  assert.strictEqual(R.fileReport(s, '24807086S', 'A1', T0 + 2 * MIN).code, 'ALREADY_REPORTED');
});
t('the student confirms within 10 minutes and the place stays in use', () => {
  const s = occupy('24807084S', 'A1');
  const filed = R.fileReport(s, '24807085S', 'A1', T0 + MIN);
  const back = R.confirmReport(s, '24807084S', filed.report.id, T0 + 5 * MIN);
  assert.ok(back.ok);
  assert.strictEqual(s.seats.A1.status, 'occupied');
  assert.strictEqual(R.confirmReport(s, '24807085S', filed.report.id, T0 + 6 * MIN).code, 'NOT_OWNER');
});
t('no confirmation within 10 minutes releases the place', () => {
  const s = occupy('24807084S', 'A1');
  const filed = R.fileReport(s, '24807085S', 'A1', T0 + MIN);
  assert.strictEqual(R.sweep(s, T0 + MIN + 10 * MIN), 1);
  assert.strictEqual(s.seats.A1.status, 'available');
  const b = s.bookings[Object.keys(s.bookings).filter(id => s.bookings[id].report && s.bookings[id].report.id === filed.report.id)[0]];
  assert.strictEqual(b.endedBy, 'report');
  assert.strictEqual(b.report.status, 'timeout');
});

t('a public-seat reminder is emailed once during the last 15 minutes', () => {
  const s = occupy('24807084S', 'A1');
  const id = s.seats.A1.bookingId;
  const end = s.bookings[id].endAt;
  assert.strictEqual(R.dueReminders(s, end - 16 * MIN).length, 0);
  assert.strictEqual(R.dueReminders(s, end - 15 * MIN).length, 1);
  const marked = R.markReminded(s, id, end - 10 * MIN);
  assert.ok(marked.ok);
  assert.strictEqual(marked.email, '24807084s@common.cpce-polyu.edu.hk');
  assert.strictEqual(R.dueReminders(s, end - 10 * MIN).length, 0);
  assert.strictEqual(R.markReminded(s, id, end - 10 * MIN).code, 'NOT_DUE');
});

t('pressing Continue keeps a public seat for another 2 hours when the session ends', () => {
  const s = occupy('24807084S', 'A1');
  const id = s.seats.A1.bookingId;
  const end = s.bookings[id].endAt;
  assert.strictEqual(R.continuePublic(s, '24807084S', 'A1', end - 20 * MIN).code, 'TOO_EARLY');
  assert.ok(R.continuePublic(s, '24807084S', 'A1', end - 10 * MIN).ok);
  assert.strictEqual(R.sweep(s, end), 1);
  assert.strictEqual(s.seats.A1.status, 'occupied');
  assert.strictEqual(s.bookings[s.seats.A1.bookingId].studentId, '24807084S');
  assert.strictEqual(s.bookings[s.seats.A1.bookingId].endAt, end + 120 * MIN);
});
t('a public seat turns green at 2 hours when Continue was not pressed', () => {
  const s = occupy('24807084S', 'A1');
  const end = s.bookings[s.seats.A1.bookingId].endAt;
  assert.strictEqual(R.sweep(s, end), 1);
  assert.strictEqual(s.seats.A1.status, 'available');
});

console.log('\n' + passed + ' tests passed');


