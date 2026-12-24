#!/usr/bin/env node
// Put the tools a fresh Windows PC lacks into the installer, so nothing has to
// be downloaded or unpacked on the user's computer to compile or simulate:
//   build/tools/arduino-cli/{arduino-cli.exe,LICENSE.txt}
//   build/tools/qemu/{xtensa,riscv32}/qemu/{bin,share}
// electron-builder copies both into the app's resources folder (package.json ›
// build.win.extraResources). Downloads are checked against pinned SHA-256s.
//
// Usage: node scripts/pack-tools.mjs   (on Windows; the Mac app gets its
// emulator from qemu-mac-pack.mjs, Linux downloads both on first use)

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { QemuManager, QEMU_RELEASE } = require('../src/main/services/esp32sim/qemu.js');
const { Toolchain, CLI_VERSION } = require('../src/main/services/toolchain.js');

if (process.platform !== 'win32') {
  console.log('pack-tools: Windows only.');
  process.exit(0);
}

const out = path.join(root, 'build', 'tools');
const stamp = path.join(out, '.stamp');
const want = `${CLI_VERSION} ${QEMU_RELEASE}`;
if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want) {
  console.log('pack-tools: up to date.');
  process.exit(0);
}
fs.rmSync(out, { recursive: true, force: true });

await new Toolchain({ managedDir: path.join(out, 'arduino-cli') }).installCli();
console.log(`pack-tools: arduino-cli ${CLI_VERSION}`);

const qemu = new QemuManager({ dataDir: path.join(out, 'download') });
for (const arch of ['xtensa', 'riscv32']) {
  await qemu.ensure(arch);
  const problem = qemu.check(arch);
  if (problem) throw new Error(`The ${arch} emulator doesn't start: ${problem}`);
  // The same emulator again, without a console window; Impulse hides the window itself.
  fs.rmSync(path.join(out, 'download', QEMU_RELEASE, arch, 'qemu', 'bin', `qemu-system-${arch}w.exe`), { force: true });
  console.log(`pack-tools: ${arch} emulator`);
}
fs.renameSync(path.join(out, 'download', QEMU_RELEASE), path.join(out, 'qemu'));
fs.rmSync(path.join(out, 'download'), { recursive: true, force: true });
fs.writeFileSync(stamp, want);
