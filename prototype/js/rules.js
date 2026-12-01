/*
 * rules.js - pure booking / check-in / auto-release rules (no DOM, no storage).
 * Works in the browser (window.Rules) and in Node (module.exports) so that the
 * same code can be unit-tested (see tests/rules.test.js).
 *
 * Seat status model (map colour):
 *   available -> green    reserved -> grey    occupied -> red
 *   verification -> grey  (peer report: the student has 10 minutes to confirm)
 */
(function (root) {
  'use strict';

  var CFG = {
    MIN_MIN: 30,        // shortest study-room / pod booking
    MAX_MIN: 120,       // longest single study-room / pod booking
    DAILY_MAX_MIN: 120, // study rooms and pod: total per student per day
    MAX_SESSIONS: 2,    // study rooms and pod: at most 2 sessions per student per day
    ADVANCE_DAYS: 2,    // study rooms and pod: bookable up to 2 library opening days ahead
    STEP_MIN: 30,       // booking length granularity (sessions start at :15 or :45, so lengths are multiples of 30)
    GRACE_MIN: 10,      // minutes after the start time to scan the desk QR before release
    EARLY_MIN: 15,      // the desk QR can be scanned this long before the start time
    REMIND_MIN: 15,     // public seat: reminder (email in the real system) this long before the session ends
    REPORT_MIN: 10,     // peer report: the student using the place has this long to confirm
    PUBLIC_MIN: 120     // public seat: fixed session, then the seat turns green; no duration choice, no daily cap
  };
  var MIN = 60000;

  function dayStart(ts) {
    var d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  // The whole booked length counts, also when the student leaves early (no refund).
  function minutesCounted(b) {
    if (b.kind === 'seat') return 0;       // public seats have no daily cap
    return b.durationMin;
  }

  // Opening hours by day of the week (CPCE Library opening-hours page, term time, checked 25 Oct 2026).
  // Public holidays and half-day holidays are not modelled: only the day of the week counts.
  //   Study rooms and the pod follow the counter service hours: Mon-Fri 09:00-21:00, Sat 10:00-17:00.
  //   Open (public) seats follow the study-place hours of the 4/F self-study area, applied to every floor:
  //   Mon-Sat 08:00-23:00.
  //   Sunday: closed (the Sunday study places are on UG/F-2/F only).
  var HOURS = {
    room: { weekday: [9, 21], saturday: [10, 17] },
    seat: { weekday: [8, 23], saturday: [8, 23] }
  };
  function isOpenDay(ts) { return new Date(ts).getDay() !== 0; }
  // { open, close } as timestamps for the day of 	s, or null when the library is closed that day.
  function hoursOf(ts, kind) {
    if (!isOpenDay(ts)) return null;
    var h = HOURS[kind === 'seat' ? 'seat' : 'room'][new Date(ts).getDay() === 6 ? 'saturday' : 'weekday'];
    var base = dayStart(ts);
    return { open: base + h[0] * 60 * MIN, close: base + h[1] * 60 * MIN };
  }  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function clock(ts) { var d = new Date(ts); return p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function hoursText(ts, kind) {
    var h = hoursOf(ts, kind);
    return h ? clock(h.open) + '\u2013' + clock(h.close) : 'closed';
  }
  function isOpenAt(ts, kind) {
    var h = hoursOf(ts, kind);
    return !!h && ts >= h.open && ts < h.close;
  }
  // Longest study-room / pod session (minutes, multiple of 30) that starts at `startAt` and ends by closing time.
  function maxDuration(startAt) {
    var h = hoursOf(startAt, 'room');
    if (!h || startAt < h.open) return 0;
    var m = Math.floor((h.close - startAt) / MIN / CFG.STEP_MIN) * CFG.STEP_MIN;
    return Math.max(0, Math.min(CFG.MAX_MIN, m));
  }
  function hoursProblem(startAt) {
    if (maxDuration(startAt) >= CFG.MIN_MIN) return null;
    var h = hoursOf(startAt, 'room');
    return { code: 'OUTSIDE_HOURS', message: 'Study rooms and the pod can be booked only inside the opening hours (' +
      (h ? hoursText(startAt, 'room') : 'closed') + ' on that day). A session must start and end inside them.' };
  }

  // The last day (start of that day) on which a study room or pod can be booked from `now`:
  // the 2nd opening day after today.
  function lastBookableDay(now) {
    var d = new Date(now), n = 0, guard = 0;
    d.setHours(0, 0, 0, 0);
    while (n < CFG.ADVANCE_DAYS && guard++ < 60) {
      d.setDate(d.getDate() + 1);
      if (isOpenDay(d.getTime())) n++;
    }
    return d.getTime();
  }
  // null when the day is fine for a study room / pod booking, otherwise { code, message }.
  function dayProblem(ts, now) {
    if (!isOpenDay(ts)) return { code: 'CLOSED_DAY', message: 'The library is closed on that day.' };
    if (ts >= lastBookableDay(now) + 24 * 60 * MIN) {
      return { code: 'TOO_FAR', message: 'Study rooms and the pod can be booked up to ' + CFG.ADVANCE_DAYS +
        ' library opening days ahead.' };
    }
    return null;
  }

  // Study rooms and the pod start at 15 or 45 minutes past the hour (CPCE regulations).
  function isSlotStart(ts) {
    var d = new Date(ts);
    return (d.getMinutes() === 15 || d.getMinutes() === 45) && d.getSeconds() === 0 && d.getMilliseconds() === 0;
  }
  function slotStartBefore(ts) {            // latest :15 / :45 boundary at or before ts
    var d = new Date(ts);
    d.setSeconds(0, 0);
    var m = d.getMinutes();
    if (m >= 45) d.setMinutes(45);
    else if (m >= 15) d.setMinutes(15);
    else { d.setHours(d.getHours() - 1); d.setMinutes(45); }
    return d.getTime();
  }
  // The slot a student can still take right now: the current one while it is inside the grace period, else the next.
  function defaultStart(now) {
    var last = slotStartBefore(now);
    return now - last < CFG.GRACE_MIN * MIN ? last : last + 30 * MIN;
  }

  // The first :15 / :45 slot that a study room or pod can be booked for, from `now`: skips closed days and
  // times outside the opening hours, stays inside the 2-opening-day window. null when there is none.
  function nextRoomSlot(now) {
    var day = dayStart(now), i, h, s, from;
    for (i = 0; i < 20; i++) {
      var ts = day + i * 24 * 60 * MIN + 12 * 60 * MIN;     // noon, safe against DST shifts
      h = hoursOf(ts, 'room');
      if (!h || dayProblem(ts, now)) continue;
      from = Math.max(h.open, dayStart(ts) === dayStart(now) ? defaultStart(now) : 0);
      s = slotStartBefore(from);
      if (s < from) s += 30 * MIN;
      if (maxDuration(s) >= CFG.MIN_MIN) return s;
    }
    return null;
  }

  var CLOSED = { cancelled: 1, expired: 1, completed: 1 };
  function slotTaken(state, seatId, start, end, exceptId) {
    var keys = Object.keys(state.bookings), i, b;
    for (i = 0; i < keys.length; i++) {
      b = state.bookings[keys[i]];
      if (b.seatId !== seatId || b.id === exceptId || CLOSED[b.status]) continue;
      if (b.startAt < end && b.endAt > start) return true;
    }
    return false;
  }

  // Study-room / pod bookings of this student that use quota on the day of `ts`: reserved, checked in,
  // finished, or forfeited (no-show). Cancelled bookings and public seats do not.
  function quotaBookings(state, studentId, ts) {
    var from = dayStart(ts), to = from + 24 * 60 * MIN, out = [];
    Object.keys(state.bookings).forEach(function (id) {
      var b = state.bookings[id];
      if (b.studentId !== studentId || b.kind === 'seat') return;
      var when = typeof b.startAt === 'number' ? b.startAt : b.createdAt;
      if (when < from || when >= to) return;
      if (b.status === 'reserved' || b.status === 'checked_in' || b.status === 'completed' ||
          (b.status === 'expired' && b.noShow)) out.push(b);
    });
    return out;
  }
  function usedMinutesToday(state, studentId, now) {
    var total = 0;
    quotaBookings(state, studentId, now).forEach(function (b) { total += minutesCounted(b); });
    return total;
  }
  function usedSessionsToday(state, studentId, now) {
    return quotaBookings(state, studentId, now).length;
  }

  function activeBookingOf(state, studentId) {
    var found = null;
    Object.keys(state.bookings).forEach(function (id) {
      var b = state.bookings[id];
      if (b.studentId === studentId && (b.status === 'reserved' || b.status === 'checked_in' || b.status === 'upcoming')) found = b;
    });
    return found;
  }

  function release(state, b, newStatus) {
    b.status = newStatus;
    var s = state.seats[b.seatId];
    if (s && s.bookingId === b.id) {
      s.status = 'available';
      s.bookingId = null;
    }
  }

  // Applies time-based transitions. Returns number of changes.
  function sweep(state, now) {
    var n = 0;
    var keys = Object.keys(state.bookings);
    // Pass 1: finish sessions and forfeit no-shows, so a seat is free before the next booking on it starts.
    keys.forEach(function (id) {
      var b = state.bookings[id];
      if (b.status === 'reserved' && now >= b.graceDeadline) {
        b.noShow = true;                            // no desk-QR scan within the grace period: quota is forfeited
        release(state, b, 'expired'); n++;
      } else if (b.status === 'checked_in' && b.report && b.report.status === 'open' && now >= b.report.deadline) {
        b.report.status = 'timeout';                // no confirmation within 10 minutes: the place is reclaimed
        b.endedBy = 'report';
        release(state, b, 'completed'); n++;
      } else if (b.status === 'checked_in' && now >= b.endAt) {
        if (b.kind === 'seat' && b.continueNext && rollPublic(state, b, now)) n++;
        else {
          b.endedBy = 'time';
          release(state, b, 'completed'); n++;        // session over: the seat turns green
        }
      }
    });
    // Pass 2: bookings whose start time has come.
    keys.forEach(function (id) {
      var b = state.bookings[id];
      if (b.status === 'upcoming' && now >= b.startAt) {
        var seat = state.seats[b.seatId];
        if (!seat || (seat.status !== 'available' && seat.bookingId !== b.id)) {
          b.status = 'expired'; n++;                // the seat was not free: not the student's fault, no quota used
        } else if (now >= b.graceDeadline) {
          b.status = 'expired'; b.noShow = true; n++;   // nobody scanned during the whole grace period
        } else {
          b.status = 'reserved';
          seat.status = 'reserved';
          seat.bookingId = b.id;
          n++;
        }
      }
    });
    return n;
  }

  function fail(code, message) { return { ok: false, code: code, message: message }; }

  // CPCE student number: 8 digits followed by S (SPEED student) or A (associate student), e.g. 24807084S.
  // The pages check this before they call book / checkIn, so a typo cannot create a booking.
  var STUDENT_ID_RE = /^\d{8}[SA]$/;
  function validStudentId(id) { return typeof id === 'string' && STUDENT_ID_RE.test(id); }
  var STUDENT_ID_HELP = 'Enter a valid student ID: 8 digits followed by S or A (for example xxxxxxxxS/A).';

  // opt.kind 'seat' = public area (fixed 2 h, no daily cap). Anything else keeps the study-room rules.
  // opt.startAt books a future slot; until then the live map stays unchanged.
  function book(state, studentId, seatId, durationMin, now, opt) {
    opt = opt || {};
    sweep(state, now);
    if (!studentId) return fail('NO_STUDENT', 'Please enter a Student ID first.');
    var seat = state.seats[seatId];
    if (!seat) return fail('NO_SEAT', 'Seat not found.');
    var publicSeat = opt.kind === 'seat';
    if (publicSeat) durationMin = CFG.PUBLIC_MIN;
    else if (typeof durationMin !== 'number' || durationMin % CFG.STEP_MIN !== 0 ||
        durationMin < CFG.MIN_MIN || durationMin > CFG.MAX_MIN) {
      return fail('BAD_DURATION', 'A booking must be ' + CFG.MIN_MIN + ', 60, 90 or ' + CFG.MAX_MIN + ' minutes.');
    }
    var startAt = typeof opt.startAt === 'number' ? opt.startAt : now;
    if (!publicSeat && !isSlotStart(startAt)) {
      return fail('BAD_START', 'Study rooms and the pod start at 15 or 45 minutes past the hour.');
    }
    // A public seat starts now. A room or pod slot can still be taken during its 10-minute grace period.
    if (startAt <= now - (publicSeat ? MIN : CFG.GRACE_MIN * MIN)) {
      return fail('PAST', publicSeat ? 'That time has already passed.' :
        'That slot started more than ' + CFG.GRACE_MIN + ' minutes ago. Choose the next one.');
    }
    var endAt = startAt + durationMin * MIN;
    if (publicSeat) {
      // Open seats cannot be booked in advance, and only while the study places are open.
      if (startAt > now + MIN) return fail('NOT_NOW', 'Open seats cannot be booked in advance. Book one when you arrive.');
      if (!isOpenDay(now)) return fail('CLOSED_DAY', 'The library is closed today.');
      if (!isOpenAt(now, 'seat')) {
        return fail('OUTSIDE_HOURS', 'Open seats are closed now. Today they are open ' + hoursText(now, 'seat') + '.');
      }
      endAt = Math.min(endAt, hoursOf(now, 'seat').close);     // the session ends at closing time
      durationMin = Math.round((endAt - startAt) / MIN);
    } else {
      var dp = dayProblem(startAt, now) || hoursProblem(startAt);
      if (dp) return fail(dp.code, dp.message);
      if (durationMin > maxDuration(startAt)) {
        return fail('OUTSIDE_HOURS', 'The session must end by closing time (' + clock(hoursOf(startAt, 'room').close) +
          '). The longest booking from this start is ' + maxDuration(startAt) + ' minutes.');
      }
    }
    var immediate = startAt <= now;
    if (immediate && seat.status !== 'available') return fail('SEAT_UNAVAILABLE', 'This seat is not available.');
    if (slotTaken(state, seatId, startAt, endAt)) {
      return fail('SEAT_UNAVAILABLE', 'This seat is already taken for that time.');
    }
    if (activeBookingOf(state, studentId)) {
      return fail('ALREADY_ACTIVE', 'You already have an active booking. Finish or cancel it first.');
    }
    if (!publicSeat) {
      if (usedSessionsToday(state, studentId, startAt) >= CFG.MAX_SESSIONS) {
        return fail('SESSION_LIMIT', 'You can book at most ' + CFG.MAX_SESSIONS +
          ' study-room or pod sessions a day.');
      }
      var used = usedMinutesToday(state, studentId, startAt);
      if (used + durationMin > CFG.DAILY_MAX_MIN) {
        return fail('DAILY_LIMIT', 'Daily limit is ' + CFG.DAILY_MAX_MIN + ' minutes. You have used ' +
          used + ' and can book at most ' + Math.max(0, CFG.DAILY_MAX_MIN - used) + ' more.');
      }
    }
    var id = 'b' + now + '_' + Object.keys(state.bookings).length;
    var b = {
      id: id, seatId: seatId, studentId: studentId, durationMin: durationMin, kind: publicSeat ? 'seat' : 'room',
      createdAt: now, startAt: startAt, endAt: endAt,
      graceDeadline: startAt + CFG.GRACE_MIN * MIN, checkedInAt: null,
      status: immediate ? 'reserved' : 'upcoming'
    };
    state.bookings[id] = b;
    if (immediate) { seat.status = 'reserved'; seat.bookingId = id; }
    return { ok: true, booking: b };
  }

  // Desk-QR scan = check-in.
  function checkIn(state, studentId, seatId, now) {
    sweep(state, now);
    if (!studentId) return fail('NO_STUDENT', 'Please enter a Student ID first.');
    var seat = state.seats[seatId];
    if (!seat) return fail('NO_SEAT', 'Unknown desk QR code.');
    var mine = activeBookingOf(state, studentId);
    if (!mine) {
      var prev = renewalOf(state, studentId, seatId, now);
      if (prev) {                                    // public seat: scan again after the 2 hours to continue
        if (!isOpenAt(now, 'seat')) return fail('OUTSIDE_HOURS', 'The library is closed, so the session cannot be continued.');
        var renewEnd = Math.min(now + CFG.PUBLIC_MIN * MIN, hoursOf(now, 'seat').close);
        if (seat.status !== 'available' || slotTaken(state, seatId, now, renewEnd)) {
          return fail('SEAT_TAKEN', 'Someone else has taken or booked this seat, so it cannot be continued.');
        }
        var id = 'r' + now + '_' + Object.keys(state.bookings).length;
        var nb = {
          id: id, seatId: seatId, studentId: studentId, durationMin: Math.round((renewEnd - now) / MIN), kind: 'seat',
          createdAt: now, startAt: now, endAt: renewEnd,
          graceDeadline: now + CFG.GRACE_MIN * MIN, checkedInAt: now, status: 'checked_in', renewedFrom: prev.id
        };
        prev.renewed = true;
        state.bookings[id] = nb;
        seat.status = 'occupied';
        seat.bookingId = id;
        return { ok: true, booking: nb, renewed: true };
      }
      if (seat.status === 'available') {
        return fail('NOT_BOOKED', 'You have no active reservation. If you booked earlier, it was released after ' +
          CFG.GRACE_MIN + ' minutes. Please book again via the portal.');
      }
      return fail('SEAT_TAKEN', 'This seat is reserved or occupied by another student.');
    }
    if (mine.seatId !== seatId) {
      return fail('WRONG_SEAT', 'This is not your seat. Your reservation is for ' + mine.seatId + '.');
    }
    if (mine.status === 'checked_in') return fail('ALREADY_CHECKED_IN', 'You are already checked in.');
    if (mine.status === 'upcoming') {
      if (now < mine.startAt - CFG.EARLY_MIN * MIN) {
        return fail('TOO_EARLY', 'Check-in opens ' + CFG.EARLY_MIN + ' minutes before the start time.');
      }
      if (seat.status !== 'available') {
        return fail('SEAT_BUSY', 'The previous session on this seat has not ended yet. Scan again when it is free.');
      }
    }
    mine.status = 'checked_in';
    mine.checkedInAt = now;
    seat.status = 'occupied';
    seat.bookingId = mine.id;
    return { ok: true, booking: mine };
  }

  // A public-seat session that ended by time can be continued by the same student, at the same seat,
  // by scanning the desk QR again within the grace period.
  function renewalOf(state, studentId, seatId, now) {
    var best = null;
    Object.keys(state.bookings).forEach(function (id) {
      var b = state.bookings[id];
      if (b.studentId === studentId && b.seatId === seatId && b.kind === 'seat' && b.status === 'completed' &&
          b.endedBy === 'time' && !b.renewed && now >= b.endAt && now - b.endAt <= CFG.GRACE_MIN * MIN) {
        if (!best || b.endAt > best.endAt) best = b;
      }
    });
    return best;
  }
  function canRenew(state, studentId, seatId, now) {
    var seat = state.seats[seatId];
    return !!(seat && seat.status === 'available' && !activeBookingOf(state, studentId) && isOpenAt(now, 'seat') &&
      renewalOf(state, studentId, seatId, now) && !slotTaken(state, seatId, now, now + CFG.PUBLIC_MIN * MIN));
  }

  // One open peer report per occupied place. The student using it then has 10 minutes to confirm.
  function fileReport(state, reporterId, seatId, now) {
    sweep(state, now);
    if (!validStudentId(reporterId)) return fail('NO_STUDENT', STUDENT_ID_HELP);
    var seat = state.seats[seatId];
    var b = seat && seat.bookingId ? state.bookings[seat.bookingId] : null;
    if (b && b.report && b.report.status === 'open') return fail('ALREADY_REPORTED', 'This place already has a report.');
    if (!seat || seat.status !== 'occupied' || !b || b.status !== 'checked_in') {
      return fail('NOT_OCCUPIED', 'Only a place that is in use can be reported.');
    }
    if (b.studentId === reporterId) return fail('OWN_SEAT', 'You cannot report your own place.');
    if (!validStudentId(b.studentId)) return fail('NO_EMAIL', 'This place has no CPCE email to notify.');
    var id = 'p' + now + '_' + Object.keys(state.bookings).length;
    b.report = {
      id: id, reporterId: reporterId, createdAt: now,
      deadline: now + CFG.REPORT_MIN * MIN, status: 'open'
    };
    seat.status = 'verification';
    return {
      ok: true, report: b.report, booking: b,
      email: b.studentId.toLowerCase() + '@common.cpce-polyu.edu.hk'
    };
  }

  // The student who is using the place confirms they are still there. The seat turns red again.
  function confirmReport(state, studentId, reportId, now) {
    sweep(state, now);
    var b = null;
    Object.keys(state.bookings).forEach(function (id) {
      var x = state.bookings[id];
      if (x.report && x.report.id === reportId) b = x;
    });
    if (!b || !b.report) return fail('NOT_FOUND', 'Report not found.');
    if (b.studentId !== studentId) return fail('NOT_OWNER', 'Only the student using this place can confirm.');
    if (b.status !== 'checked_in' || b.report.status !== 'open') return fail('CLOSED', 'This report is already closed.');
    b.report.status = 'confirmed';
    var seat = state.seats[b.seatId];
    if (seat && seat.bookingId === b.id) seat.status = 'occupied';
    return { ok: true, booking: b };
  }

  // The next public-seat end if a session starts at startAt, or null when the library is already closed.
  function nextPublicEnd(startAt) {
    var h = hoursOf(startAt, 'seat');
    if (!h || startAt >= h.close) return null;
    return Math.min(startAt + CFG.PUBLIC_MIN * MIN, h.close);
  }
  // Pressed during the last 15 minutes. The next 2 hours begins by itself when this session ends.
  function continuePublic(state, studentId, seatId, now) {
    sweep(state, now);
    var b = activeBookingOf(state, studentId);
    if (!b || b.seatId !== seatId || b.kind !== 'seat' || b.status !== 'checked_in') {
      return fail('NOT_ACTIVE', 'You are not using this seat.');
    }
    if (b.continueNext) return { ok: true, booking: b, already: true };
    if (!(b.endAt > now && b.endAt - now <= CFG.REMIND_MIN * MIN)) {
      return fail('TOO_EARLY', 'Continue is available in the last 15 minutes.');
    }
    if (!nextPublicEnd(b.endAt)) {
      return fail('CLOSING', 'The library closes when this session ends, so it cannot continue.');
    }
    b.continueNext = true;
    return { ok: true, booking: b };
  }
  function canContinuePublic(state, studentId, seatId, now) {
    var b = activeBookingOf(state, studentId);
    return !!(b && b.seatId === seatId && b.kind === 'seat' && b.status === 'checked_in' && !b.continueNext &&
      b.endAt > now && b.endAt - now <= CFG.REMIND_MIN * MIN && nextPublicEnd(b.endAt));
  }
  function rollPublic(state, b, now) {
    var start = b.endAt, end = nextPublicEnd(start), seat = state.seats[b.seatId];
    if (!end || !seat || seat.bookingId !== b.id) return false;
    var nid = 'c' + start + '_' + b.id;
    b.status = 'completed';
    b.endedBy = 'time';
    b.continued = true;
    state.bookings[nid] = {
      id: nid, seatId: b.seatId, studentId: b.studentId,
      durationMin: Math.round((end - start) / MIN), kind: 'seat',
      createdAt: now, startAt: start, endAt: end,
      graceDeadline: start + CFG.GRACE_MIN * MIN, checkedInAt: start,
      status: 'checked_in', continuedFrom: b.id
    };
    seat.status = 'occupied';
    seat.bookingId = nid;
    return true;
  }

  // Public seat, checked in, 15 minutes or less before the end.
  function reminderOf(state, studentId, now) {
    var b = activeBookingOf(state, studentId);
    if (b && b.kind === 'seat' && b.status === 'checked_in' && b.endAt > now && b.endAt - now <= CFG.REMIND_MIN * MIN) return b;
    return null;
  }
  function dueReminders(state, now) {
    var list = [];
    Object.keys(state.bookings).forEach(function (id) {
      var b = state.bookings[id];
      if (b.kind === 'seat' && b.status === 'checked_in' && !b.reminded && validStudentId(b.studentId) &&
          b.endAt > now && b.endAt - now <= CFG.REMIND_MIN * MIN) list.push(b);
    });
    return list;
  }
  function markReminded(state, bookingId, now) {
    var b = state.bookings[bookingId];
    if (!b || b.reminded || b.kind !== 'seat' || b.status !== 'checked_in') return fail('NOT_DUE', 'No reminder is due.');
    if (!(b.endAt > now && b.endAt - now <= CFG.REMIND_MIN * MIN)) return fail('NOT_DUE', 'No reminder is due.');
    if (!validStudentId(b.studentId)) return fail('NO_EMAIL', 'This place has no CPCE email to notify.');
    b.reminded = true;
    return { ok: true, booking: b, email: b.studentId.toLowerCase() + '@common.cpce-polyu.edu.hk' };
  }

  // Cancel before check-in, or leave early after check-in.
  function endBooking(state, studentId, bookingId, now) {
    sweep(state, now);
    var b = state.bookings[bookingId];
    if (!b || b.studentId !== studentId) return fail('NOT_FOUND', 'Booking not found.');
    if (b.status === 'reserved' || b.status === 'upcoming') {
      // CPCE: a study room or pod booking can be cancelled only before its start time.
      if (b.status === 'reserved' && b.kind !== 'seat') {
        return fail('TOO_LATE', 'A study room or pod booking can be cancelled only before its start time.');
      }
      release(state, b, 'cancelled');
      return { ok: true, booking: b };
    }
    if (b.status === 'checked_in') {
      b.endedBy = 'left';                            // the full booked time still counts; no renewal after leaving
      release(state, b, 'completed');
      return { ok: true, booking: b };
    }
    return fail('NOT_ACTIVE', 'This booking is already finished.');
  }

  function counts(state, seatIds) {
    var c = { available: 0, reserved: 0, occupied: 0, verification: 0, total: 0 };
    seatIds.forEach(function (id) {
      var s = state.seats[id];
      if (!s) return;
      c[s.status]++; c.total++;
    });
    return c;
  }

  function colourOf(status) {
    return status === 'available' ? 'green' : status === 'occupied' ? 'red' : 'grey';
  }

  // Deterministic pseudo-random generator so the demo is repeatable.
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // Simulated "other students": roughly 45% of seats are in use (clearly synthetic data).
  // crowd === false starts with every place free (no simulated students), so only real bookings show.
  function seed(seatIds, now, seedNo, crowd) {
    var r = rng(seedNo || 2026);
    var state = { seats: {}, bookings: {}, clockOffsetMs: 0, version: 1 };
    var n = 0;
    function ri(a, b) { return a + Math.floor(r() * (b - a + 1)); }
    var closed = crowd === false || !isOpenAt(now, 'seat');   // nobody is in the library while it is closed
    seatIds.forEach(function (id) {
      state.seats[id] = { status: 'available', bookingId: null };
      var x = closed ? 1 : r();
      if (x < 0.32) {                       // checked in (red)
        var e = ri(5, 60), rem = ri(Math.max(15, CFG.MIN_MIN - e), CFG.MAX_MIN - e);
        var bid = 'sim' + (++n);
        state.bookings[bid] = {
          id: bid, seatId: id, studentId: 'SIM-' + n, durationMin: e + rem,
          createdAt: now - e * MIN, startAt: now - e * MIN, endAt: now + rem * MIN,
          graceDeadline: now - e * MIN + CFG.GRACE_MIN * MIN, checkedInAt: now - (e - 1) * MIN, status: 'checked_in'
        };
        state.seats[id] = { status: 'occupied', bookingId: bid };
      } else if (x < 0.45) {                // just booked, waiting for QR scan (grey)
        var ago = ri(0, 7), bid2 = 'sim' + (++n);
        state.bookings[bid2] = {
          id: bid2, seatId: id, studentId: 'SIM-' + n, durationMin: 60,
          createdAt: now - ago * MIN, startAt: now - ago * MIN, endAt: now - ago * MIN + 60 * MIN,
          graceDeadline: now - ago * MIN + CFG.GRACE_MIN * MIN, checkedInAt: null, status: 'reserved'
        };
        state.seats[id] = { status: 'reserved', bookingId: bid2 };
      }
    });
    return state;
  }

  // Fill free places with simulated students (grey = just booked, red = checked in) for the demo.
  // Real bookings and places that are already taken are left alone. Returns how many places were filled.
  function addCrowd(state, seatIds, now, seedNo) {
    var fresh = seed(seatIds, now, seedNo, true), added = 0;
    var busy = {};
    Object.keys(state.bookings).forEach(function (k) {
      var b = state.bookings[k];
      if (!CLOSED[b.status]) busy[b.seatId] = true;
    });
    seatIds.forEach(function (id) {
      var f = fresh.seats[id];
      if (!f || f.status === 'available') return;
      var cur = state.seats[id];
      if (busy[id] || (cur && (cur.status !== 'available' || cur.bookingId))) return;
      var nb = fresh.bookings[f.bookingId];
      var nid, k = 0;
      do { nid = 'sim' + now.toString(36) + '_' + (++k); } while (state.bookings[nid]);   // never reuse an id
      added++;
      nb.id = nid; nb.studentId = 'SIM-' + nid;
      state.bookings[nid] = nb;
      state.seats[id] = { status: f.status, bookingId: nid };
    });
    return added;
  }

  var api = {
    addCrowd: addCrowd, validStudentId: validStudentId, STUDENT_ID_HELP: STUDENT_ID_HELP,
    CFG: CFG, dayStart: dayStart, usedMinutesToday: usedMinutesToday, activeBookingOf: activeBookingOf,
    sweep: sweep, book: book, checkIn: checkIn, endBooking: endBooking, counts: counts, slotTaken: slotTaken,
    colourOf: colourOf, seed: seed, isSlotStart: isSlotStart, defaultStart: defaultStart,
    canRenew: canRenew, canContinuePublic: canContinuePublic, continuePublic: continuePublic, reminderOf: reminderOf, dueReminders: dueReminders, markReminded: markReminded, fileReport: fileReport, confirmReport: confirmReport, usedSessionsToday: usedSessionsToday,
    isOpenDay: isOpenDay, dayProblem: dayProblem, hoursOf: hoursOf, hoursText: hoursText, isOpenAt: isOpenAt,
    maxDuration: maxDuration, hoursProblem: hoursProblem, nextRoomSlot: nextRoomSlot
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Rules = api;
})(typeof window !== 'undefined' ? window : this);

