// Time-range filter helpers: pull a timestamp out of a log line and compare it
// with a [from, to] window. Pure functions, DOM-free: window.FrontailTime in
// the browser, require() in Node. Times are epoch milliseconds.
(function(root) {
  'use strict';

  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  // Only the head of a line carries the time; scanning further would pick up
  // dates quoted inside messages.
  var SCAN_CHARS = 120;

  var ISO = /(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,9}))?(?:\s?(Z|[+-]\d{2}:?\d{2})(?!\d))?/;
  var SLASH = /(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/;
  var APACHE = /(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})/;
  var JAVA = /(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?/;
  var SYSLOG = /\b([A-Z][a-z]{2})\s+(\d{1,2}) (\d{2}):(\d{2}):(\d{2})\b/;

  function offsetMinutes(zone) {
    if (!zone || zone === 'Z') return 0;
    var m = /^([+-])(\d{2}):?(\d{2})$/.exec(zone);
    if (!m) return null;
    return (m[1] === '-' ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
  }

  function valid(mon, day, h, mi, s) {
    return mon >= 0 && mon <= 11 && day >= 1 && day <= 31 && h <= 23 && mi <= 59 && s <= 60;
  }

  // Builds the instant: local time when the line names no zone, exact when it does.
  function build(y, mon, d, h, mi, s, ms, offset) {
    if (!valid(mon, d, h, mi, s)) return null;
    if (offset === null || offset === undefined) return new Date(y, mon, d, h, mi, s, ms).getTime();
    return Date.UTC(y, mon, d, h, mi, s, ms) - offset * 60000;
  }

  function millis(fraction) {
    return fraction ? parseInt((fraction + '00').slice(0, 3), 10) : 0;
  }

  /**
   * Epoch ms of the timestamp a line starts with, or null when it has none.
   * Understands ISO 8601 (also with a space), apache/nginx access, nginx error,
   * Tomcat/Java ("30-Nov-2026 12:34:56.789") and syslog ("Nov 30 12:34:56",
   * which has no year: the closest year not in the future is used).
   * @param {string} text
   * @param {number} [now] reference instant for year-less syslog stamps
   * @returns {number|null}
   */
  function parseTimestamp(text, now) {
    if (typeof text !== 'string') return null;
    var head = text.length > SCAN_CHARS ? text.slice(0, SCAN_CHARS) : text;
    var m = ISO.exec(head);
    if (m) {
      var off = m[8] ? offsetMinutes(m[8]) : null;
      return build(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], millis(m[7]), off);
    }
    m = APACHE.exec(head);
    if (m) {
      var mon = MONTHS[m[2].toLowerCase()];
      if (mon === undefined) return null;
      return build(+m[3], mon, +m[1], +m[4], +m[5], +m[6], 0, offsetMinutes(m[7]));
    }
    m = JAVA.exec(head);
    if (m) {
      var jm = MONTHS[m[2].toLowerCase()];
      if (jm === undefined) return null;
      return build(+m[3], jm, +m[1], +m[4], +m[5], +m[6], millis(m[7]), null);
    }
    m = SLASH.exec(head);
    if (m) return build(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], 0, null);
    m = SYSLOG.exec(head);
    if (m) {
      var sm = MONTHS[m[1].toLowerCase()];
      if (sm === undefined) return null;
      var ref = typeof now === 'number' ? now : Date.now();
      var year = new Date(ref).getFullYear();
      var ts = build(year, sm, +m[2], +m[3], +m[4], +m[5], 0, null);
      // A December line read in January belongs to last year.
      if (ts !== null && ts > ref + 86400000) ts = build(year - 1, sm, +m[2], +m[3], +m[4], +m[5], 0, null);
      return ts;
    }
    return null;
  }

  function hasRange(state) {
    return typeof state.timeFrom === 'number' || typeof state.timeTo === 'number';
  }

  /** True when `ts` falls in the state's window; an unknown time never does. */
  function inRange(ts, state) {
    if (!hasRange(state)) return true;
    if (typeof ts !== 'number') return false;
    if (typeof state.timeFrom === 'number' && ts < state.timeFrom) return false;
    if (typeof state.timeTo === 'number' && ts > state.timeTo) return false;
    return true;
  }

  /** "2026-11-30T12:30" (a datetime-local value, local time) to epoch ms, or null. */
  function parseLocalInput(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || '').trim());
    if (!m) return null;
    return build(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0, 0, null);
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** Epoch ms to the "YYYY-MM-DDTHH:mm" form a datetime-local input takes. */
  function toLocalInput(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  var api = {
    parseTimestamp: parseTimestamp,
    inRange: inRange,
    hasRange: hasRange,
    parseLocalInput: parseLocalInput,
    toLocalInput: toLocalInput
  };

  root.FrontailTime = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
