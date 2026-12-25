/**
 * What Impulse has learned, nearest first, like a processor's caches:
 *
 *   1. this computer: fixes made here (FixCapture's file);
 *   2. common: the fixes most people need, fetched once a day and kept on disk;
 *   3. Impulse Cloud: every shared fix, and fixes for similar errors.
 *
 * A step is only taken when the one before has nothing proven. Sharing works
 * both ways: with it off nothing leaves this computer and nothing is fetched.
 * @module main/services/ai/learning/learning
 */
const fs = require('fs');
const path = require('path');
const { signatureOf, redact } = require('./fixCapture');

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOUD_MS = 2000; // the failed build's answer waits no longer than this
const DIFF_CHARS = 1200;
const SOURCE = /\.(?:ino|cpp|cc|c|h|hpp|pde)$/i;

/** Worked for several people, or tried again and it worked more often than not. */
const proven = (f) => Number(f.worked) > Number(f.failed || 0) || (Number(f.users) >= 2 && !(Number(f.failed) > Number(f.worked || 0)));

/** A sketch folder's source files as { name: text }, bounded. Never throws. */
function sketchFiles(sketchPath) {
  const files = {};
  try {
    const dir = fs.statSync(sketchPath).isDirectory() ? sketchPath : path.dirname(sketchPath);
    for (const name of fs.readdirSync(dir).filter((f) => SOURCE.test(f)).slice(0, 20)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).size <= 128 * 1024) files[name] = fs.readFileSync(full, 'utf8');
    }
  } catch { /* the sketch was moved or deleted */ }
  return files;
}

/**
 * @param {{ capture: import('./fixCapture').FixCapture, cloud: object|null, commonFile?: string|null, shareOn: () => boolean, now?: () => number }} deps
 */
function createLearning({ capture, cloud = null, commonFile = null, shareOn, now = Date.now }) {
  const online = () => shareOn() && !!cloud?.status().signedIn;

  const send = async (record, call) => {
    if (!online()) return;
    const res = await call(record).catch(() => null);
    if (res?.ok) capture.markShared(record.id);
  };
  const shareFix = (fix) => send(fix, (f) => cloud.shareFix(f));
  const shareUnsolved = (u) => send(u, (x) => cloud.shareUnsolved(x));
  capture.on('fix', shareFix);
  capture.on('unsolved', shareUnsolved);
  capture.on('outcome', (o) => { if (online()) cloud.fixOutcome(o).catch(() => {}); });

  // The common fixes: one small answer a day, kept for when the cloud is slow or away.
  let common = { at: 0, signatures: [] };
  try { common = { ...common, ...JSON.parse(fs.readFileSync(commonFile, 'utf8')) }; } catch { /* none yet */ }
  let fetching = false;
  const refreshCommon = async () => {
    if (fetching || !online() || now() - common.at < DAY_MS) return;
    fetching = true;
    try {
      const res = await cloud.commonFixes();
      if (!res?.ok || !Array.isArray(res.data?.signatures)) return;
      common = { at: now(), signatures: res.data.signatures };
      if (commonFile) fs.writeFileSync(commonFile, JSON.stringify(common), 'utf8');
    } catch { /* the next sign of life tries again */ } finally { fetching = false; }
  };

  /** Records kept while signed out or offline go when the account is back. */
  const drain = () => {
    for (const fix of capture.unshared().slice(-20)) shareFix(fix);
    for (const u of capture.unsharedUnsolved().slice(-20)) shareUnsolved(u);
    refreshCommon();
  };

  const shown = (f) => ({ fixedBy: f.fixedBy, board: f.board, coreVersion: f.coreVersion, diff: String(f.diff || '').slice(0, DIFF_CHARS) });

  return {
    drain,
    sketchFiles,

    /**
     * Known fixes for a failure: this computer's, then other people's, then
     * those for similar errors. `proven` says whether to apply or only consider them.
     */
    async known({ output, kind, failureCode, board, sketchPath }) {
      const local = capture.lookup(output, kind, failureCode);
      const out = {
        hash: local.hash, seenHere: local.count, proven: local.fixes.length > 0,
        local: local.fixes.map((f) => ({ fixedBy: f.fixedBy, board: f.board, diff: f.diff.slice(0, DIFF_CHARS), at: f.at })), shared: [],
      };
      const offered = local.fixes.map((f) => ({ id: f.id, diff: f.diff }));
      if (shareOn()) {
        const near = common.signatures.filter((s) => s.hash === local.hash && s.diff && s.diffHash);
        let shared = near.filter(proven);
        let similar = [];
        if (!shared.length && !local.fixes.length && online()) {
          const { signature } = signatureOf(output, kind, failureCode);
          const excerpt = redact(signature).slice(0, 600);
          const res = await Promise.race([
            cloud.knownFixes(local.hash, board, excerpt).catch(() => null),
            new Promise((resolve) => { setTimeout(() => resolve(null), CLOUD_MS).unref?.(); }),
          ]);
          if (res?.ok && res.data) {
            out.sharedCount = res.data.fixes;
            out.sharedUsers = res.data.users;
            shared = res.data.known || [];
            similar = res.data.similar || [];
          }
        }
        if (!shared.length) shared = near;
        out.shared = shared.map(shown);
        out.proven = out.proven || shared.some(proven);
        // Only when nothing fits exactly: an error like this one, and what helped there.
        if (similar.length && !shared.length && !local.fixes.length) out.similar = similar.slice(0, 2).map((f) => ({ error: f.signature, ...shown(f) }));
        offered.push(...shared, ...similar);
      }
      capture.offered(sketchPath, local.hash, offered.map(({ id, hash, diffHash, diff }) => ({ id, hash, diffHash, diff })));
      return out;
    },
  };
}

module.exports = { createLearning, sketchFiles, proven };
