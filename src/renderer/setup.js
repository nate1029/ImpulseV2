// First-run setup: when arduino-cli, the AVR core or (on Apple silicon)
// Rosetta is missing, install it, with progress and without asking. The ESP32
// boards follow; Impulse can be used while they download.

const STEPS = [
  { id: 'cli', label: 'Arduino command-line tools', done: (s) => !!s.cli },
  { id: 'rosetta', label: 'Rosetta (Apple silicon)', done: (s) => s.rosetta !== 'missing', only: (s) => s.rosetta !== 'not-needed' },
  { id: 'core', label: 'Arduino boards (Uno, Nano, Mega)', done: (s) => s.avrCore },
  { id: 'esp32', label: 'ESP32 boards', done: (s) => s.esp32Core },
];

function describe(status) {
  if (status.ready) return 'Everything Impulse needs to compile and upload is installed.';
  if (!status.supported && !status.cli) return 'Impulse can\'t download the Arduino tools for this computer. Install arduino-cli from arduino.cc, then restart Impulse.';
  return 'Impulse is installing the official Arduino and ESP32 tools. This happens once and takes a few minutes; you don\'t need to do anything.';
}

/**
 * Show the setup dialog, which starts by itself. Resolves true once Impulse can
 * be used, false if the user chose to do it later.
 * @param {object} status from window.electronAPI.toolchain.status()
 */
export function showSetupDialog(status) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'impulse-dialog-overlay';
    overlay.innerHTML = `
      <div class="impulse-dialog wide setup-dialog" role="dialog" aria-modal="true" aria-labelledby="impulseSetupTitle">
        <h3 class="impulse-dialog-title" id="impulseSetupTitle">Setting up Impulse</h3>
        <p class="impulse-dialog-message"></p>
        <ol class="setup-steps"></ol>
        <div class="setup-progress" hidden>
          <div class="setup-progress-label" aria-live="polite"></div>
          <div class="setup-progress-track"><div class="setup-progress-bar"></div></div>
        </div>
        <p class="impulse-dialog-error" role="alert"></p>
        <div class="impulse-dialog-actions">
          <button type="button" class="impulse-dialog-btn secondary" data-act="later">Later</button>
          <button type="button" class="impulse-dialog-btn primary" data-act="setup">Install</button>
        </div>
      </div>`;
    const $ = (sel) => overlay.querySelector(sel);
    $('.impulse-dialog-message').textContent = describe(status);
    const list = $('.setup-steps');
    const render = (s, activeStep = null) => {
      list.innerHTML = '';
      for (const step of STEPS) {
        if (step.only && !step.only(s)) continue;
        const li = document.createElement('li');
        const done = step.done(s);
        li.className = `setup-step ${done ? 'done' : step.id === activeStep ? 'active' : 'todo'}`;
        li.innerHTML = '<span class="setup-step-mark" aria-hidden="true"></span><span class="setup-step-label"></span><span class="setup-step-state"></span>';
        li.querySelector('.setup-step-label').textContent = step.label;
        li.querySelector('.setup-step-state').textContent = done
          ? (step.id === 'cli' && s.cli ? `found${s.cli.version ? ` · ${s.cli.version}` : ''}` : 'ready')
          : step.id === activeStep ? 'installing…' : 'will be installed';
        list.appendChild(li);
      }
    };
    render(status);

    const setupBtn = $('[data-act="setup"]');
    const laterBtn = $('[data-act="later"]');
    const progress = $('.setup-progress');
    const bar = $('.setup-progress-bar');
    const label = $('.setup-progress-label');
    const possible = status.supported || status.cli;
    if (status.ready || !possible) setupBtn.hidden = true;
    if (status.ready) laterBtn.textContent = 'Done';

    let stop = null;
    const finish = (value) => {
      stop?.();
      overlay.remove();
      resolve(value);
    };

    laterBtn.addEventListener('click', () => finish(false));
    const install = async () => {
      setupBtn.hidden = true;
      laterBtn.hidden = true;
      $('.impulse-dialog-error').textContent = '';
      progress.hidden = false;
      let active = null;
      stop = window.electronAPI.toolchain.onProgress((p) => {
        if (p.step !== active) { active = p.step; render(status, active); }
        label.textContent = p.percent === null ? p.message : `${p.message} ${p.percent}%`;
        bar.style.width = p.percent === null ? '100%' : `${p.percent}%`;
        bar.classList.toggle('indeterminate', p.percent === null);
      });
      const res = await window.electronAPI.toolchain.setup().catch((e) => ({ success: false, error: e.message }));
      if (res?.success && res.data?.ready) {
        status = res.data;
        if (!status.esp32Core) {
          // Usable already: the ESP32 boards finish behind the window if the person goes on.
          render(status, active = 'esp32');
          setupBtn.hidden = false;
          setupBtn.textContent = 'Start using Impulse';
          setupBtn.onclick = () => finish(true);
          setupBtn.focus();
          const esp32 = await window.electronAPI.toolchain.installCore('esp32').catch(() => null);
          if (esp32?.success) {
            status.esp32Core = true;
            window.dispatchEvent(new Event('impulse:cores-changed'));
          }
          // Not installed (no connection, say): choosing an ESP32 board installs it then.
        }
        if (!overlay.isConnected) return;
        render(status);
        label.textContent = 'All set.';
        bar.style.width = '100%';
        bar.classList.remove('indeterminate');
        setTimeout(() => finish(true), 600);
        return;
      }
      stop?.();
      stop = null;
      if (res?.data) status = res.data;
      render(status);
      $('.impulse-dialog-error').textContent = res?.error || 'Setup didn\'t finish. Check your internet connection and try again.';
      setupBtn.textContent = 'Try again';
      setupBtn.hidden = false;
      laterBtn.hidden = false;
      setupBtn.focus();
    };
    setupBtn.onclick = install;
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !laterBtn.hidden) { e.preventDefault(); finish(false); }
    });
    document.body.appendChild(overlay);
    if (setupBtn.hidden) laterBtn.focus();
    else install();
  });
}

/** Check the toolchain; ask to install what's missing. Resolves true when ready. */
export async function ensureToolchain({ force = false } = {}) {
  const res = await window.electronAPI?.toolchain?.status?.().catch(() => null);
  if (!res?.success) return false;
  if (res.data.ready && !force) return true;
  return showSetupDialog(res.data);
}
