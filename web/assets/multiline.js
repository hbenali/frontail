// Multi-line log entries: tells a stack-trace / traceback continuation from a
// new entry, so the UI can fold the continuation under the line that started
// it. Pure function, DOM-free: window.FrontailMultiline in the browser,
// require() in Node.
(function(root) {
  'use strict';

  // An entry that starts with a timestamp is never a continuation, even when
  // it is indented (some loggers pad their output).
  var STARTS_WITH_TIME = /^\s*(?:\[|\()?(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/][A-Za-z]{3}[-/]\d{4}|[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2})/;
  // Java / Kotlin / Scala, Go, Python and Node frames, plus the markers that
  // sit at column 0 inside a trace.
  var MARKERS = [
    /^Caused by:/,
    /^Suppressed:/,
    /^\.\.\. \d+ (?:more|common frames omitted)/,
    /^Traceback \(most recent call last\):/,
    /^During handling of the above exception/,
    /^The above exception was the direct cause/,
    /^goroutine \d+ \[/,
    /^panic:/
  ];
  // A fully qualified Java/Kotlin exception line ("java.lang.IllegalStateException: boom")
  // opens the trace right under the log line that reported it.
  var QUALIFIED_EXCEPTION = /^[a-z][\w$]*(?:\.[\w$]+)+(?:Exception|Error|Throwable)\b/;
  // The last line of a Python traceback sits at column 0: "ValueError: msg".
  var EXCEPTION_LINE = /^[A-Za-z_][\w.]*(?:Error|Exception|Warning|Exit|Interrupt)(?::|$)/;

  /**
   * @param {string} text one raw log line
   * @param {boolean} [afterContinuation] the previous line of the same source
   *   was a continuation (or the head of a group that has some)
   * @returns {boolean}
   */
  function isContinuation(text, afterContinuation) {
    if (typeof text !== 'string' || text.length === 0) return false;
    if (STARTS_WITH_TIME.test(text)) return false;
    // Indented text belongs to the entry above it: "\tat com.x.Y(Y.java:1)",
    // `  File "x.py", line 3`, wrapped JSON, aligned continuation lines.
    if (/^[ \t]+\S/.test(text)) return true;
    if (QUALIFIED_EXCEPTION.test(text)) return true;
    for (var i = 0; i < MARKERS.length; i++) {
      if (MARKERS[i].test(text)) return true;
    }
    return !!afterContinuation && EXCEPTION_LINE.test(text);
  }

  var api = { isContinuation: isContinuation };

  root.FrontailMultiline = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
