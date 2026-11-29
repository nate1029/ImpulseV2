const fs = require('fs');
const os = require('os');
const path = require('path');
const { OwnKey, vendorOf, mask } = require('../ownKey');

describe('ownKey', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownkey-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('vendor from prefix', () => {
    expect(vendorOf('sk-proj-abc')).toBe('openai');
    expect(vendorOf('sk-ant-abc')).toBe('claude');
    expect(vendorOf('nope')).toBeNull();
  });

  test('saves, loads and clears a key', () => {
    const k = new OwnKey({ file: path.join(dir, 'k.json'), env: {} });
    expect(k.load()).toBeNull();
    k.save('sk-proj-1234567890abcd');
    expect(k.load()).toEqual({ key: 'sk-proj-1234567890abcd', source: 'saved' });
    k.clear();
    expect(k.load()).toBeNull();
  });

  test('reads a UTF-16 .env.local written by PowerShell', () => {
    const envFile = path.join(dir, '.env.local');
    fs.writeFileSync(envFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('OPENAI_API_KEY=sk-proj-xyz\r\n', 'utf16le')]));
    const k = new OwnKey({ file: path.join(dir, 'k.json'), env: {}, envFile });
    expect(k.load()).toEqual({ key: 'sk-proj-xyz', source: 'env' });
  });

  test('apply points the agent at the vendor', () => {
    const agent = { registerProvider: jest.fn(), setProvider: jest.fn(), router: () => {} };
    const k = new OwnKey({ file: path.join(dir, 'k.json'), env: {} });
    expect(k.apply(agent, 'sk-ant-abc')).toBe('claude');
    expect(agent.ownKey).toBe('claude');
    expect(agent.router).toBeNull();
    expect(k.apply(agent, 'garbage')).toBeNull();
  });

  test('mask hides the middle', () => {
    expect(mask('sk-proj-1234567890abcd')).toBe('sk-proj…abcd');
  });
});
