'use strict';

const { isContinuation } = require('../web/assets/multiline');
const { parseTimestamp, inRange, parseLocalInput, toLocalInput } = require('../web/assets/timefilter');
const Filters = require('../web/assets/filters');

describe('multiline', () => {
  it('treats indented frames and trace markers as continuations', () => {
    [
      '\tat com.example.Foo.bar(Foo.java:42)',
      '    at Object.<anonymous> (/app/index.js:3:9)',
      '  File "/app/x.py", line 3, in main',
      'Caused by: java.io.IOException: nope',
      '... 12 more',
      'Traceback (most recent call last):',
      'goroutine 1 [running]:',
      'java.lang.IllegalStateException: boom',
      'org.springframework.beans.BeansException',
    ].forEach((line) => isContinuation(line, false).should.equal(true, line));
  });

  it('keeps ordinary entries, blank lines and dated indented lines as heads', () => {
    [
      '2026-01-01 10:00:00 ERROR boom',
      'Nov 30 12:00:00 host sshd[1]: ok',
      '127.0.0.1 - - [30/Nov/2026:12:00:00 +0000] "GET / HTTP/1.1" 200 5',
      '',
      '   2026-01-01 10:00:00 padded but dated',
      'plain message',
      'Error: something plain',
    ].forEach((line) => isContinuation(line, false).should.equal(false, line));
  });

  it('takes the closing Python exception line only after a continuation', () => {
    isContinuation('ValueError: bad value', false).should.equal(false);
    isContinuation('ValueError: bad value', true).should.equal(true);
  });
});

describe('timefilter', () => {
  const local = (y, mo, d, h, mi, s, ms = 0) => new Date(y, mo - 1, d, h, mi, s, ms).getTime();

  it('parses ISO 8601 with and without a zone or fraction', () => {
    parseTimestamp('2026-11-30T12:34:56.789Z INFO x').should.equal(Date.UTC(2026, 10, 30, 12, 34, 56, 789));
    parseTimestamp('2026-11-30 12:34:56,5 INFO').should.equal(local(2026, 11, 30, 12, 34, 56, 500));
    parseTimestamp('2026-11-30T12:34:56+02:00 x').should.equal(Date.UTC(2026, 10, 30, 10, 34, 56));
    parseTimestamp('{"time":"2026-11-30T12:34:56Z","msg":"x"}').should.equal(Date.UTC(2026, 10, 30, 12, 34, 56));
  });

  it('parses apache, tomcat, nginx error and syslog stamps', () => {
    parseTimestamp('1.2.3.4 - - [30/Nov/2026:12:34:56 +0100] "GET /"').should.equal(Date.UTC(2026, 10, 30, 11, 34, 56));
    parseTimestamp('30-Nov-2026 12:34:56.789 INFO [main]').should.equal(local(2026, 11, 30, 12, 34, 56, 789));
    parseTimestamp('2026/11/30 12:34:56 [error] 1#1').should.equal(local(2026, 11, 30, 12, 34, 56));
    const now = local(2026, 11, 30, 18, 0, 0);
    parseTimestamp('Nov 30 12:34:56 host sshd[1]: x', now).should.equal(local(2026, 11, 30, 12, 34, 56));
    // a December line read in January belongs to the previous year
    parseTimestamp('Dec 31 23:00:00 host x', local(2027, 1, 2, 9, 0, 0)).should.equal(local(2026, 12, 31, 23, 0, 0));
  });

  it('returns null without a timestamp or with an impossible one', () => {
    (parseTimestamp('just text') === null).should.be.true();
    (parseTimestamp('2026-13-45 99:99:99 x') === null).should.be.true();
    (parseTimestamp('') === null).should.be.true();
  });

  it('checks a window; an unknown time never passes while one is set', () => {
    inRange(5, {}).should.be.true();
    inRange(null, {}).should.be.true();
    inRange(5, { timeFrom: 3, timeTo: 8 }).should.be.true();
    inRange(2, { timeFrom: 3 }).should.be.false();
    inRange(9, { timeTo: 8 }).should.be.false();
    inRange(null, { timeFrom: 3 }).should.be.false();
  });

  it('round-trips datetime-local values', () => {
    parseLocalInput('2026-11-30T12:30').should.equal(local(2026, 11, 30, 12, 30, 0));
    toLocalInput(local(2026, 11, 30, 12, 30, 0)).should.equal('2026-11-30T12:30');
    (parseLocalInput('') === null).should.be.true();
    (parseLocalInput('nonsense') === null).should.be.true();
  });
});

describe('filters: time range and folded entries', () => {
  const base = { levelFilters: { error: true, warn: true, info: true, debug: true } };

  it('hides lines outside the window and lines without a time', () => {
    const state = { ...base, timeFrom: 100, timeTo: 200 };
    Filters.isVisible('x', null, state, 150).should.be.true();
    Filters.isVisible('x', null, state, 50).should.be.false();
    Filters.isVisible('x', null, state, null).should.be.false();
    Filters.isVisible('x', null, base, null).should.be.true();
  });

  it('judges a group by its head for source/level/time and by all lines for text', () => {
    const state = { ...base, filterValue: 'nope' };
    Filters.textHit('Caused by: nope', state).should.be.true();
    Filters.isGroupVisible('ERROR boom', null, state, null, true).should.be.true();
    Filters.isGroupVisible('ERROR boom', null, state, null, false).should.be.false();
    // inverted: hidden as soon as any line contains the text
    const inverted = { ...state, invertFilter: true };
    Filters.isGroupVisible('ERROR boom', null, inverted, null, true).should.be.false();
    Filters.isGroupVisible('ERROR boom', null, inverted, null, false).should.be.true();
    // the head's time still gates the whole group
    Filters.isGroupVisible('x', null, { ...base, timeFrom: 10 }, 5, false).should.be.false();
  });
});
