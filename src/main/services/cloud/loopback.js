/**
 * Browser sign-in for the desktop app (RFC 8252 loopback + PKCE): listen on a
 * random 127.0.0.1 port, let the browser sign in with Google or GitHub, and receive
 * a one-time code at /callback that only this app's verifier can redeem.
 * @module main/services/cloud/loopback
 */

const http = require('http');

/** What the browser shows once the app has the answer. Self-contained: nothing to load, nothing to wait for. */
const page = (ok) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Impulse</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:12px;background:#0c0c0d;color:#ededee;font:15px/1.5 system-ui,sans-serif;text-align:center}h1{margin:0;font-size:24px;font-weight:600}p{margin:0;color:#a0a0a6}i{width:10px;height:10px;border-radius:50%;background:${ok ? '#4ade80' : '#f87171'}}</style>
<i></i><h1>${ok ? 'You\'re signed in' : 'That didn\'t finish'}</h1><p>${ok ? 'Go back to Impulse. You can close this tab.' : 'Close this tab and choose Sign in again in Impulse.'}</p></html>`;

/**
 * Start listening. `code` resolves with { params, finish } once the browser comes
 * back; call finish(ok) to show the person how it went.
 * @param {{ state: string, timeoutMs?: number }} opts
 * @returns {Promise<{ port: number, code: Promise<{ params: URLSearchParams, finish: (ok: boolean) => void }>, close: () => void, cancel: () => void }>}
 */
function listenForCode({ state, timeoutMs = 5 * 60 * 1000 }) {
  return new Promise((resolveListening, rejectListening) => {
    let settle;
    let fail;
    const code = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
    code.catch(() => {});
    let timer = null;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method !== 'GET' || url.pathname !== '/callback') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
        return;
      }
      // A request without our state isn't from this sign-in: ignore it.
      if (url.searchParams.get('state') !== state) {
        res.writeHead(400, { 'content-type': 'text/plain' });
        res.end('This sign-in link does not belong to the Impulse window that is waiting.');
        return;
      }
      clearTimeout(timer);
      settle({
        params: url.searchParams,
        finish: (ok) => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
          // Close only once the page has gone out.
          res.end(page(ok), () => close());
        },
      });
    });

    /** Stop listening; `force` also drops open connections (cancel, timeout). */
    function close(force = false) {
      clearTimeout(timer);
      server.close();
      if (force) server.closeAllConnections?.();
    }

    server.on('error', (error) => {
      fail(error);
      rejectListening(error);
    });
    server.listen(0, '127.0.0.1', () => {
      timer = setTimeout(() => {
        fail(Object.assign(new Error('The sign-in took too long. Try again.'), { code: 'timeout' }));
        close(true);
      }, timeoutMs);
      timer.unref?.();
      resolveListening({
        port: server.address().port,
        code,
        // After a code arrived this only stops listening; before, it cancels.
        close: () => {
          fail(Object.assign(new Error('Sign-in cancelled.'), { code: 'cancelled' }));
          close(false);
        },
        cancel: () => {
          fail(Object.assign(new Error('Sign-in cancelled.'), { code: 'cancelled' }));
          close(true);
        },
      });
    });
  });
}

module.exports = { listenForCode };
