/**
 * EVZO — δωρεάν οδηγός: καταγραφή email + αυτόματη σειρά follow-up.
 *
 * ΤΙ ΚΑΝΕΙ
 *   doPost()    γράφει κάθε email στο φύλλο "Leads"
 *   followUps() τρέχει μία φορά την ημέρα και στέλνει τα μηνύματα
 *               της σειράς όταν έρθει η ώρα τους
 *
 * ΡΥΘΜΙΣΗ (μία φορά)
 *   Project Settings → Script Properties → RESEND_API_KEY = re_...
 *   Triggers → followUps → Time-driven → Day timer → 9am-10am
 */

var SHEET_NAME = 'Leads';
var MAIL_FROM  = 'EVZO <books@evzomethod.com>';
var REPLY_TO   = 'evzomethod@outlook.com';
var SITE       = 'https://evzomethod.com';

/* Η σειρά: μέρες μετά την εγγραφή, και το μήνυμα κάθε φοράς. */
var SEQUENCE = [
  { day: 1, key: 'd1' },
  { day: 3, key: 'd3' },
  { day: 6, key: 'd6' },
  { day: 10, key: 'd10' }
];

/* ---------------------------------------------------------- capture */

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_();
    var p = (e && e.parameter) ? e.parameter : {};
    var email = String(p.email || '').trim().slice(0, 254);

    if (!/^[^@\s]+@[^@\s.]+\.[^@\s]{2,}$/.test(email)) {
      return ContentService.createTextOutput('bad');
    }

    /* Ίδιο email δύο φορές: δεν ξαναγράφεται. */
    var known = sh.getLastRow() > 1
      ? sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues()
          .map(function (r) { return String(r[0]).toLowerCase(); })
      : [];
    if (known.indexOf(email.toLowerCase()) !== -1) {
      return ContentService.createTextOutput('ok');
    }

    sh.appendRow([
      new Date(),
      email,
      String(p.lang || 'el').slice(0, 8),
      String(p.source || '').slice(0, 60),
      ''                     /* στήλη: ποια μηνύματα στάλθηκαν */
    ]);

    return ContentService.createTextOutput('ok');
  } catch (err) {
    return ContentService.createTextOutput('err');
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return ContentService.createTextOutput('ok');
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(['Ημερομηνία', 'Email', 'Γλώσσα', 'Πηγή', 'Στάλθηκαν']);
    sh.getRange('A1:E1').setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 150);
    sh.setColumnWidth(2, 240);
  }
  return sh;
}

/* ------------------------------------------------------- follow-ups */

function followUps() {
  var key = PropertiesService.getScriptProperties().getProperty('RESEND_API_KEY');
  if (!key) { Logger.log('Λείπει το RESEND_API_KEY'); return; }

  var sh = sheet_();
  var last = sh.getLastRow();
  if (last < 2) return;

  var rows = sh.getRange(2, 1, last - 1, 5).getValues();
  var now = new Date();
  var sent = 0;

  for (var i = 0; i < rows.length; i++) {
    var joined = rows[i][0];
    var email  = String(rows[i][1] || '').trim();
    var lang   = String(rows[i][2] || 'el').toLowerCase().indexOf('en') === 0 ? 'en' : 'el';
    var done   = String(rows[i][4] || '');

    if (!email || !(joined instanceof Date)) continue;

    var age = Math.floor((now - joined) / 86400000);

    for (var j = 0; j < SEQUENCE.length; j++) {
      var step = SEQUENCE[j];
      if (age < step.day) continue;
      if (done.indexOf(step.key) !== -1) continue;

      var mail = COPY[lang][step.key];
      if (send_(key, email, mail.subject, mail.html)) {
        done = done ? done + ',' + step.key : step.key;
        sh.getRange(i + 2, 5).setValue(done);
        sent++;
      }
      break;              /* ένα μήνυμα ανά άτομο ανά ημέρα */
    }
  }
  Logger.log('Στάλθηκαν: ' + sent);
}

function send_(key, to, subject, html) {
  try {
    var res = UrlFetchApp.fetch('https://api.resend.com/emails', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + key },
      payload: JSON.stringify({
        from: MAIL_FROM,
        to: [to],
        reply_to: REPLY_TO,
        subject: subject,
        html: html
      }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    if (code >= 200 && code < 300) return true;
    Logger.log('Resend ' + code + ': ' + res.getContentText());
    return false;
  } catch (err) {
    Logger.log('Σφάλμα αποστολής: ' + err);
    return false;
  }
}

/* --------------------------------------------------------- the copy */

function wrap_(bodyHtml, ctaText, ctaHref, signoff) {
  return '' +
  '<div style="margin:0;padding:28px 16px;background:#F3F1EA;' +
  'font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">' +
    '<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;' +
    'border:1px solid #E3E0D6;padding:32px 28px">' +
      '<div style="font-size:13px;font-weight:800;letter-spacing:.16em;' +
      'color:#14543D;margin-bottom:22px">E V Z O</div>' +
      bodyHtml +
      '<a href="' + ctaHref + '" style="display:inline-block;margin:22px 0 4px;' +
      'padding:13px 22px;border-radius:99px;background:#14543D;color:#fff;' +
      'font-weight:700;font-size:15px;text-decoration:none">' + ctaText + '</a>' +
      '<p style="margin:22px 0 0;font-size:14px;line-height:1.6;color:#55635C">' +
      signoff + '</p>' +
    '</div>' +
    '<p style="max-width:560px;margin:16px auto 0;font-size:12px;line-height:1.5;' +
    'color:#8A948F;text-align:center">EVZO &middot; evzomethod.com<br>' +
    'Πήρες αυτό το email επειδή κατέβασες τον δωρεάν οδηγό. ' +
    'Απάντησε &laquo;stop&raquo; και δεν θα ξαναλάβεις.</p>' +
  '</div>';
}

var P = 'margin:0 0 14px;font-size:16px;line-height:1.65;color:#1B2420';

var COPY = {
  el: {
    d1: {
      subject: 'Διάλεξες κλάδο;',
      html: wrap_(
        '<p style="' + P + '">Χθες κατέβασες τον οδηγό. Μία ερώτηση μόνο:</p>' +
        '<p style="' + P + '"><strong>ποιον από τους επτά κλάδους θα δούλευες;</strong></p>' +
        '<p style="' + P + '">Μην το σκέφτεσαι πολύ. Διάλεξε αυτόν που έχει τις ' +
        'περισσότερες επιχειρήσεις στην περιοχή σου, ή αυτόν που ήδη καταλαβαίνεις ' +
        'λίγο. Και τα δύο είναι σωστά. Το λάθος είναι να μη διαλέξεις.</p>' +
        '<p style="' + P + '">Απάντησε σε αυτό το email και πες μου ποιον. Διαβάζω ' +
        'όλα τα μηνύματα.</p>',
        'Δες το πρόγραμμα', SITE,
        'Μάρκος<br><span style="color:#8A948F">Διαφημίσεις Meta &middot; Lead generation</span>')
    },
    d3: {
      subject: 'Το κομμάτι που δεν είχε ο οδηγός',
      html: wrap_(
        '<p style="' + P + '">Ο οδηγός σου έδωσε τον χάρτη: ποιοι πληρώνουν και τι ' +
        'τους λες.</p>' +
        '<p style="' + P + '">Αυτό που δεν σου έδωσε είναι η ίδια η δουλειά. Πώς ' +
        'στήνεις την καμπάνια. Τι γράφεις μέσα στη διαφήμιση. Πού στέλνεις τον ' +
        'κόσμο που την πατάει. Πώς παραδίδεις τα leads και πώς χρεώνεις κάθε μήνα.</p>' +
        '<p style="' + P + '">Αυτά τα δείχνω μία προς μία, σε τέσσερις κλήσεις ' +
        'των 30 λεπτών. Ένας προς έναν, όχι σε ομάδα. Σε επτά μέρες τρέχει η ' +
        'πρώτη σου καμπάνια.</p>',
        'Δες τι περιλαμβάνει', SITE + '/#program',
        'Μάρκος')
    },
    d6: {
      subject: 'Γιατί οι περισσότεροι δεν ξεκινάνε ποτέ',
      html: wrap_(
        '<p style="' + P + '">Δεν είναι τα λεφτά και δεν είναι ο χρόνος.</p>' +
        '<p style="' + P + '">Είναι ότι δεν ξέρουν αν θα τα καταφέρουν, οπότε ' +
        'διαβάζουν άλλο ένα άρθρο, βλέπουν άλλο ένα βίντεο, και περνάει ο χρόνος ' +
        'χωρίς να πατήσουν ποτέ &laquo;δημοσίευση&raquo; σε μία διαφήμιση.</p>' +
        '<p style="' + P + '">Γι\' αυτό το πρόγραμμα δεν είναι βίντεο που ' +
        'παρακολουθείς. Είμαστε οι δυο μας σε κλήση και στήνουμε τη δική σου ' +
        'καμπάνια, μαζί, μέχρι να τρέχει.</p>' +
        '<p style="' + P + '">Κρατάς τη θέση σου με <strong>€50</strong>. ' +
        'Αφαιρούνται από το σύνολο, και τα παίρνεις πίσω αν αλλάξεις γνώμη.</p>',
        'Κράτα τη θέση σου', SITE + '/#offer',
        'Μάρκος')
    },
    d10: {
      subject: 'Τελευταίο μήνυμα από εμένα',
      html: wrap_(
        '<p style="' + P + '">Δεν θα σε ξαναενοχλήσω.</p>' +
        '<p style="' + P + '">Αν ο οδηγός σού φάνηκε χρήσιμος και σκέφτεσαι ακόμα ' +
        'να το κάνεις, η πόρτα είναι ανοιχτή. Αν όχι, κανένα πρόβλημα: κράτα τον ' +
        'οδηγό, είναι δικός σου.</p>' +
        '<p style="' + P + '">Ένα πράγμα μόνο, είτε το κάνεις μαζί μου είτε όχι: ' +
        '<strong>διάλεξε έναν κλάδο και μίλα σε μία επιχείρηση αυτή την εβδομάδα.</strong> ' +
        'Η πρώτη κουβέντα είναι πάντα το δύσκολο κομμάτι, και είναι πολύ πιο ' +
        'εύκολη απ\' όσο νομίζεις.</p>',
        'evzomethod.com', SITE,
        'Καλή επιτυχία,<br>Μάρκος')
    }
  },
  en: {
    d1: {
      subject: 'Did you pick an industry?',
      html: wrap_(
        '<p style="' + P + '">You downloaded the guide yesterday. One question:</p>' +
        '<p style="' + P + '"><strong>which of the seven would you work?</strong></p>' +
        '<p style="' + P + '">Do not overthink it. Pick the one with the most ' +
        'businesses near you, or the one you already understand a little. Both ' +
        'are right. The mistake is not picking.</p>' +
        '<p style="' + P + '">Reply to this email and tell me which one. I read ' +
        'every message.</p>',
        'See the programme', SITE,
        'Markos<br><span style="color:#8A948F">Meta Ads &middot; Lead Generation</span>')
    },
    d3: {
      subject: 'The part the guide left out',
      html: wrap_(
        '<p style="' + P + '">The guide gave you the map: who pays, and what to ' +
        'say to them.</p>' +
        '<p style="' + P + '">What it did not give you is the work itself. How to ' +
        'build the campaign. What to write in the ad. Where to send the people who ' +
        'click it. How to deliver the leads and how to charge every month.</p>' +
        '<p style="' + P + '">I show you those one by one, across four 30-minute ' +
        'calls. One to one, not a group. In seven days your first campaign is ' +
        'running.</p>',
        'See what is included', SITE + '/#program',
        'Markos')
    },
    d6: {
      subject: 'Why most people never start',
      html: wrap_(
        '<p style="' + P + '">It is not the money and it is not the time.</p>' +
        '<p style="' + P + '">It is not knowing whether they can do it, so they ' +
        'read one more article, watch one more video, and never press publish on ' +
        'a single ad.</p>' +
        '<p style="' + P + '">That is why this is not a course you watch. It is ' +
        'the two of us on a call building your campaign together, until it runs.</p>' +
        '<p style="' + P + '">You hold your place with <strong>&euro;50</strong>. ' +
        'It comes off the total, and you get it back if you change your mind.</p>',
        'Hold your place', SITE + '/#offer',
        'Markos')
    },
    d10: {
      subject: 'Last email from me',
      html: wrap_(
        '<p style="' + P + '">I will not bother you again.</p>' +
        '<p style="' + P + '">If the guide was useful and you are still thinking ' +
        'about it, the door is open. If not, no problem at all: keep the guide, ' +
        'it is yours.</p>' +
        '<p style="' + P + '">One thing either way: <strong>pick one industry and ' +
        'talk to one business this week.</strong> The first conversation is always ' +
        'the hard part, and it is far easier than you think.</p>',
        'evzomethod.com', SITE,
        'Good luck,<br>Markos')
    }
  }
};

/* ------------------------------------------------------------- test */

function testSend() {
  var key = PropertiesService.getScriptProperties().getProperty('RESEND_API_KEY');
  var me  = Session.getActiveUser().getEmail();
  Logger.log('Δοκιμή προς: ' + me);
  Logger.log(send_(key, me, '[TEST] ' + COPY.el.d1.subject, COPY.el.d1.html));
}
