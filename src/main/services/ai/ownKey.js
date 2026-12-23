/**
 * Bring your own key: an OpenAI or Anthropic API key, kept on this computer
 * (encrypted with the OS keychain when available). When set, the agent talks
 * to that vendor directly and Impulse sign-in is not needed.
 * @module main/services/ai/ownKey
 */
const fs = require('fs');

const VENDORS = {
  openai: { module: './providers/openaiProvider', model: 'gpt-4.1', test: /^sk-(?!ant-)/ },
  claude: { module: './providers/claudeProvider', model: null, test: /^sk-ant-/ },
};

/** Which vendor a key belongs to, from its prefix. */
function vendorOf(key) {
  return Object.keys(VENDORS).find((v) => VENDORS[v].test.test(key)) || null;
}

class OwnKey {
  /** @param {{ file: string, safeStorage?: import('electron').SafeStorage, env?: Record<string,string|undefined>, envFile?: string }} opts */
  constructor({ file, safeStorage = null, env = process.env, envFile = null }) {
    this.file = file;
    this.safeStorage = safeStorage;
    this.env = env;
    this.envFile = envFile;
  }

  /** The key in use: environment, then .env.local, then the saved one. */
  load() {
    const fromEnv = String(this.env.OPENAI_API_KEY || this.env.ANTHROPIC_API_KEY || '').trim();
    if (fromEnv) return { key: fromEnv, source: 'env' };
    if (this.envFile) {
      try {
        // ponytail: strips a BOM; PowerShell's `echo > file` writes UTF-16, so decode that too.
        const buf = fs.readFileSync(this.envFile);
        const text = (buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8')).replace(/^\uFEFF/, '');
        const line = text.split(/\r?\n/).find((l) => /^(OPENAI|ANTHROPIC)_API_KEY=/.test(l));
        const key = line?.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
        if (key) return { key, source: 'env' };
      } catch { /* no file */ }
    }
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const key = saved.encrypted && this.safeStorage?.isEncryptionAvailable()
        ? this.safeStorage.decryptString(Buffer.from(saved.key, 'base64'))
        : saved.key;
      if (key) return { key, source: 'saved' };
    } catch { /* none saved */ }
    return null;
  }

  save(key) {
    const encrypted = !!this.safeStorage?.isEncryptionAvailable();
    const stored = encrypted ? this.safeStorage.encryptString(key).toString('base64') : key;
    fs.writeFileSync(this.file, JSON.stringify({ encrypted, key: stored }), { mode: 0o600 });
  }

  clear() {
    fs.rmSync(this.file, { force: true });
  }

  /** Point the agent at the key's vendor. Returns the vendor, or null when there is no usable key. */
  apply(aiAgent, key) {
    const vendor = key ? vendorOf(key) : null;
    if (!vendor) return null;
    const spec = VENDORS[vendor];
    aiAgent.registerProvider(vendor, require(spec.module));
    aiAgent.router = null;
    aiAgent.setProvider(vendor, key, (vendor === 'openai' && this.env.OPENAI_MODEL) || spec.model);
    aiAgent.ownKey = vendor;
    return vendor;
  }
}

/** A key with only its ends showing. */
const mask = (key) => (key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : '…');

module.exports = { OwnKey, vendorOf, mask };
