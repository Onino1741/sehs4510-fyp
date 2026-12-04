var SECRET = ''; // YOUR_SECRET: leave blank here; put your own value in to test email
var SITE = 'https://fypprototype-28d39.web.app/student.html';

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.secret !== SECRET) return text('CPCE peer-report mailer is running.');
  if (p.action === 'report') return sendReport(p.email, p.seatId, p.reportId);
  if (p.action === 'remind') return sendReminder(p.email, p.seatId, p.endAt);
  if (p.to) {
    MailApp.sendEmail({
      to: p.to,
      subject: 'CPCE Library test email',
      htmlBody: '<p>This is a test. The peer-report mailer can send mail.</p>'
    });
    return text('Test email sent to ' + p.to);
  }
  return text('Authorized, but nothing to send.');
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    if (!data || data.secret !== SECRET) return json({ ok: false, error: 'unauthorized' });
    var sent = sendReport(data.email, data.seatId, data.reportId);
    return json({ ok: true, detail: sent.getContent() });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function sendReport(email, seat, reportId) {
  email = String(email || '');
  seat = String(seat || '');
  reportId = String(reportId || '');
  if (!/^\d{8}[SAas]@common\.cpce-polyu\.edu\.hk$/.test(email)) return text('Bad email.');
  if (!seat || !reportId) return text('Missing seat or report.');
  // The link opens the same seat page as the desk QR code (?scan=<seat>), so a pop-up asks for I am still here.
  var link = SITE + '?scan=' + encodeURIComponent(seat) + '&confirmReport=' + encodeURIComponent(reportId);
  var qrUrl = 'https://fypprototype-28d39.web.app/qr/desk-' + seat + '.png';
  var options = {
    to: email,
    subject: 'CPCE Library: your seat was reported',
    htmlBody: '<p>Hello,</p>'
      + '<p>Another student reported <b>' + escapeHtml(seat) + '</b> as unattended.</p>'
      + '<p>If you are still using this place, open the link below within 10 minutes and press <b>I am still here</b>:</p>'
      + '<p><a href="' + link + '">I am still here</a></p>'
      + '<p>You can also scan the QR code below. It is the same QR code as on the desk.</p>'
      + '<p><img src="' + qrUrl + '" alt="QR code for this seat" width="180" height="180"></p>'
      + '<p><a href="' + qrUrl + '">QR code</a></p>'
      + '<p>If you do not confirm, the seat is released.</p>'
  };
  try {
    options.attachments = [qrBlob(seat)];
  } catch (err) {}
  MailApp.sendEmail(options);
  return text('Report email sent to ' + email);
}

function seatPage(seat) {
  return SITE + '?scan=' + encodeURIComponent(seat);
}
function qrBlob(seat) {
  var url = 'https://fypprototype-28d39.web.app/qr/desk-' + seat + '.png';
  var blob = UrlFetchApp.fetch(url).getBlob();
  blob.setName('seat-qr.png');
  blob.setContentType('image/png');
  return blob;
}
function sendReminder(email, seat, endAt) {
  email = String(email || '');
  seat = String(seat || '');
  endAt = String(endAt || '');
  if (!/^\d{8}[SAsa]@common\.cpce-polyu\.edu\.hk$/.test(email)) return text('Bad email.');
  if (!seat || !endAt) return text('Missing seat or end time.');
  var page = seatPage(seat);
  var qrUrl = 'https://fypprototype-28d39.web.app/qr/desk-' + seat + '.png';
  var options = {
    to: email,
    subject: 'CPCE Library: your public seat ends soon',
    htmlBody: '<p>Hello,</p>'
      + '<p>Your public seat <b>' + escapeHtml(seat) + '</b> ends at <b>' + escapeHtml(endAt) + '</b>.</p>'
      + '<p>Open this seat and press <b>Continue</b>. Another 2 hours then starts by itself. If you do not, the seat turns green.</p>'
      + '<p><a href="' + page + '">Open this seat</a></p>'
      + '<p><img src="' + qrUrl + '" alt="QR code for this seat" width="180" height="180"></p>'
      + '<p><a href="' + qrUrl + '">QR code</a></p>'
  };
  try {
    options.attachments = [qrBlob(seat)];
  } catch (err) {}
  MailApp.sendEmail(options);
  return text('Reminder email sent to ' + email);
}

function text(s) { return HtmlService.createHtmlOutput(String(s)); }
function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
  });
}
