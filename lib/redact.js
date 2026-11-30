'use strict';

/**
 * Server-side redaction: masks secrets in a log line before it leaves the
 * process (live stream, history reads and downloads alike), so a browser, a
 * proxy or a saved file never sees them.
 *
 * Every rule is a global regex plus a replacement. The built-in rules are kept
 * to patterns that cannot backtrack badly; user patterns come from the
 * operator's own command line, so they are compiled once at startup and
 * rejected when they would match the empty string.
 */

const MASK = '[REDACTED]';

/** Luhn checksum, so only digit runs that are real card numbers are masked. */
function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

/** @type {Array<{ name?: string, rx: RegExp, replace: string | ((...m: any[]) => string) }>} */
const BUILTIN_RULES = [
  {
    // scheme://user:password@host
    name: 'url-credentials',
    rx: /([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi,
    replace: `$1${MASK}@`,
  },
  {
    name: 'authorization',
    rx: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g,
    replace: `$1 ${MASK}`,
  },
  {
    name: 'jwt',
    rx: /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g,
    replace: MASK,
  },
  {
    name: 'aws-access-key',
    rx: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: MASK,
  },
  {
    // password=..., "token": "...", api_key: ..., secret=...
    name: 'secret-assignment',
    rx: /((?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi,
    replace: `$1${MASK}`,
  },
  {
    name: 'email',
    rx: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
    replace: '[email]',
  },
  {
    name: 'card-number',
    rx: /\b\d(?:[ -]?\d){12,18}\b/g,
    replace: (match) => {
      const digits = match.replace(/[ -]/g, '');
      return luhnValid(digits) ? '[card]' : match;
    },
  },
];

/**
 * Compiles one --redact value. `/pattern/flags` selects flags; a bare string
 * is a case-sensitive pattern.
 * @param {string} spec
 * @returns {RegExp}
 */
function compilePattern(spec) {
  const text = String(spec);
  const slashed = /^\/(.+)\/([a-z]*)$/s.exec(text);
  const source = slashed ? slashed[1] : text;
  const flags = slashed ? slashed[2] : '';
  let rx;
  try {
    rx = new RegExp(source, flags.includes('g') ? flags : `${flags}g`);
  } catch (err) {
    throw new Error(`Invalid --redact pattern ${JSON.stringify(text)}: ${err.message}`, { cause: err });
  }
  if (new RegExp(rx.source, rx.flags).test('')) {
    throw new Error(`--redact pattern ${JSON.stringify(text)} matches the empty string`);
  }
  return rx;
}

/**
 * @param {{ redact?: string[], redactDefaults?: boolean }} options
 * @returns {null | ((text: string) => string)} null when nothing is configured
 */
function createRedactor(options) {
  const custom = (options.redact || []).map((spec) => ({
    rx: compilePattern(spec),
    replace: MASK,
  }));
  const rules = (options.redactDefaults ? BUILTIN_RULES : []).concat(custom);
  if (!rules.length) return null;

  return (text) => {
    let out = text;
    for (const rule of rules) {
      rule.rx.lastIndex = 0;
      out = out.replace(rule.rx, /** @type {any} */ (rule.replace));
    }
    return out;
  };
}

module.exports = { createRedactor, compilePattern, BUILTIN_RULES, MASK };
