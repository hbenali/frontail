'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { io: connectSocket } = require('socket.io-client');
const parseOptions = require('../lib/options_parser');
const { start } = require('../lib/frontail');
const { createRedactor, compilePattern } = require('../lib/redact');

describe('redact', () => {
  describe('createRedactor', () => {
    it('is null when nothing is configured', () => {
      (createRedactor({}) === null).should.be.true();
      (createRedactor({ redact: [] }) === null).should.be.true();
    });

    it('masks custom patterns and honours /pattern/flags', () => {
      const redact = createRedactor({ redact: ['sid=\\w+', '/ACME-\\d+/i'] });
      redact('login sid=abc123 ok acme-42').should.equal('login [REDACTED] ok [REDACTED]');
    });

    it('rejects an invalid or empty-matching pattern', () => {
      (() => compilePattern('(')).should.throw(/Invalid --redact pattern/);
      (() => compilePattern('x*')).should.throw(/matches the empty string/);
    });

    describe('defaults', () => {
      const redact = createRedactor({ redactDefaults: true });

      it('masks URL credentials, keeping scheme and user', () => {
        redact('db postgres://app:s3cr3t@db:5432/x').should.equal('db postgres://app:[REDACTED]@db:5432/x');
      });

      it('masks Bearer / Basic tokens and JWTs', () => {
        redact('Authorization: Bearer abcDEF123456').should.not.containEql('abcDEF123456');
        redact('tok eyJhbGciOi.eyJzdWIiOjE.sig_nature1').should.equal('tok [REDACTED]');
      });

      it('masks password/token assignments in several spellings', () => {
        redact('password=hunter2 user=bob').should.equal('password=[REDACTED] user=bob');
        redact('{"api_key": "abc123xyz"}').should.not.containEql('abc123xyz');
        redact('client_secret: topsecret').should.equal('client_secret: [REDACTED]');
      });

      it('masks emails, AWS key ids and only valid card numbers', () => {
        redact('mail jane.doe+x@example.co.uk sent').should.equal('mail [email] sent');
        redact('key AKIAIOSFODNN7EXAMPLE').should.equal('key [REDACTED]');
        redact('card 4111 1111 1111 1111 paid').should.equal('card [card] paid');
        // fails the Luhn check: an order number, not a card
        redact('order 1234 5678 9012 3456').should.equal('order 1234 5678 9012 3456');
      });

      it('leaves ordinary lines alone', () => {
        const line = '2026-01-01 12:00:00 INFO GET /index.html 200 12ms';
        redact(line).should.equal(line);
      });
    });
  });

  describe('end to end', function e2e() {
    this.timeout(10000);
    let dir;
    let log;
    let app;
    const SECRET = 'hunter2-very-secret';

    const get = (base, urlPath) =>
      new Promise((resolve, reject) => {
        http
          .get(`${base}${urlPath}`, (res) => {
            let body = '';
            res.on('data', (c) => {
              body += c;
            });
            res.on('end', () => resolve({ headers: res.headers, body }));
          })
          .on('error', reject);
      });

    before(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontail-redact-'));
      log = path.join(dir, 'a.log');
      fs.writeFileSync(log, `login password=${SECRET} for bob@example.com\nplain line\n`);
      app = start(
        parseOptions(['node', 'frontail', '-p', '0', '-h', '127.0.0.1', '-n', '5', '--redact-defaults', log])
      );
      if (!app.server.listening) await new Promise((r) => app.server.once('listening', r));
    });

    after(async () => {
      await new Promise((r) => app.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const connect = async () => {
      const base = `http://127.0.0.1:${app.server.address().port}`;
      const ns = (await get(base, '/')).body.match(/[0-9a-f]{32}/)[0];
      const socket = connectSocket(`${base}/${ns}`, { transports: ['websocket'], reconnection: false });
      await new Promise((resolve) => socket.on('options:source-info', resolve));
      return { base, socket };
    };

    it('masks buffered and live lines sent to the browser', async () => {
      const { socket } = await connect();
      const lines = [];
      socket.on('line', (l) => lines.push(l.t));
      fs.appendFileSync(log, 'again password=live-secret-1\n');
      await new Promise((r) => setTimeout(r, 1500));
      socket.close();

      lines.join('\n').should.not.containEql(SECRET);
      lines.join('\n').should.not.containEql('live-secret-1');
      lines.join('\n').should.not.containEql('bob@example.com');
      lines.join('\n').should.containEql('password=[REDACTED]');
    });

    for (const mode of [{ lines: 50 }, { full: true }]) {
      it(`masks history reads (${Object.keys(mode)[0]})`, async () => {
        const { socket } = await connect();
        const rows = [];
        socket.on('bulk-lines', (b) => rows.push(...b.lines));
        const ended = new Promise((resolve) => socket.on('read-end', resolve));
        socket.emit('read-from-start', { fileIndex: 0, seq: 1, force: true, ...mode });
        await ended;
        socket.close();
        rows.join('\n').should.not.containEql(SECRET);
        rows.join('\n').should.containEql('password=[REDACTED]');
      });
    }

    it('masks downloads, raw and sanitized', async () => {
      const base = `http://127.0.0.1:${app.server.address().port}`;
      for (const q of ['file=0', 'file=0&sanitize=1']) {
        const res = await get(base, `/download?${q}`);
        res.body.should.not.containEql(SECRET);
        res.body.should.containEql('plain line');
        res.body.should.containEql('password=[REDACTED]');
      }
    });
  });
});
