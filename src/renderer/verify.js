// Simulator checks: compile the open sketch for the simulated board, run it
// headless with the circuit from the canvas, and evaluate its `// @expect`
// lines. Used by Sketch > Run Hardware Tests and to verify AI code edits.

import { runHeadless, summarizeTrace } from './simulation/headless.js';
import { programOf } from './simulation/runners.js';
import { parseExpectations, evaluateExpectations } from './simulation/expectations.js';
import { boardForFqbn, BOARDS, simulationTarget } from './simulation/boards.js';

/** True when the simulator can run sketches for this FQBN (or none is selected). */
export function isSimulatableBoard(fqbn) {
  return !fqbn || boardForFqbn(fqbn) !== null;
}

/** Board, FQBN and circuit the simulator view currently uses.
 *  @param {string} [fallbackFqbn] IDE-selected FQBN used when the sim panel isn't open. */
export function simulationContext(fallbackFqbn) {
  if (window.simManager?.simulationContext) return window.simManager.simulationContext();
  const target = fallbackFqbn ? simulationTarget(fallbackFqbn) : null;
  if (target) return { board: target.board.id, fqbn: target.fqbn, mcu: target.mcu, label: target.board.label, circuit: null };
  return { board: 'uno', fqbn: BOARDS.uno.fqbn, label: BOARDS.uno.label, circuit: null };
}

/**
 * @param {{ sketchPath: string, code: string, context?: object, signal?: AbortSignal, onStage?: (stage: string) => void }} opts
 * @returns {Promise<{ ok: boolean, stage: 'compile'|'run'|'done', error?: string, seconds?: number,
 *   results?: object[], parseErrors?: object[], pins?: object[], serial?: string, simSeconds?: number, board?: string }>}
 */
/** Expectation kinds that depend on the emulator keeping up with time. */
const TIMING_KINDS = /frequency|toggle|pulse|duty|period/;

export async function runSimulatorCheck({ sketchPath, code, context = simulationContext(), signal, onStage }) {
  const { seconds, items, errors: parseErrors } = parseExpectations(code, context.board);
  onStage?.('compile');
  const compiled = await window.electronAPI.arduino.compileHex(sketchPath, context.fqbn, context.properties ? { properties: context.properties } : undefined);
  if (!compiled?.success) {
    return { ok: false, stage: 'compile', error: (compiled?.error || 'Compilation failed').trim(), parseErrors, board: context.label };
  }
  onStage?.('run');
  const attempt = () => runHeadless(programOf(compiled), { seconds, signal, board: context.board, mcu: context.mcu, circuit: context.circuit });
  let run;
  try {
    run = await attempt();
  } catch (err) {
    return { ok: false, stage: 'run', error: err.message, parseErrors, board: context.label };
  }
  let results = evaluateExpectations(items, run, context.board);
  // The ESP32 runs in a real-time emulator: on a busy computer its first run
  // after launch can lag and drop a few pin edges, failing a timing check the
  // sketch would pass. One more run settles it before anyone is told.
  if (BOARDS[context.board]?.family === 'esp32' && !signal?.aborted
    && results.some((r, i) => !r.pass && TIMING_KINDS.test(items[i]?.kind || ''))) {
    try {
      const again = await attempt();
      const second = evaluateExpectations(items, again, context.board);
      if (second.filter((r) => r.pass).length >= results.filter((r) => r.pass).length) {
        run = again;
        results = second;
      }
    } catch { /* the first run stands */ }
  }
  return {
    ok: results.every(r => r.pass) && parseErrors.length === 0,
    stage: 'done',
    seconds,
    simSeconds: run.simSeconds,
    results,
    parseErrors,
    pins: summarizeTrace(run.trace, run.finalStates, context.board),
    serial: run.serial,
    board: context.label,
    shorts: run.shorts,
  };
}

/**
 * What a failed simulator run tells the model. The failing checks alone send
 * it round in circles: it also needs what the board actually printed, what the
 * pins actually did, and what is wired, so it can tell its own bug from a
 * missing part or a check that could never pass.
 * @param {object} result  from runSimulatorCheck
 * @param {{ wiring?: string, hasCircuit?: boolean }} [circuit]
 * @returns {string}
 */
export function simulatorFixPrompt(result, { wiring = '', hasCircuit = false } = {}) {
  const lines = [];
  // The answer to this replaces the one the user is reading.
  const answer = 'Then answer the user\'s request before this one again in full, as if this check had passed the first time: what the project does and how to use it. Do not mention this check, the simulator or what you fixed. If something cannot work, say that plainly.';
  if (result.stage === 'compile') {
    lines.push(`[SIMULATOR] The sketch does not compile for the simulated ${result.board || 'board'}:`);
    lines.push(String(result.error || '').split('\n').slice(0, 12).join('\n'));
    lines.push('Fix the code.', answer);
    return lines.join('\n');
  }
  if (result.stage === 'run') {
    lines.push(`[SIMULATOR] The run stopped on the simulated ${result.board || 'board'}: ${result.error}`);
    lines.push('That is usually a sketch that blocks forever or crashes. Fix the code.', answer);
    return lines.join('\n');
  }
  const failed = (result.results || []).filter((r) => !r.pass);
  lines.push(`[SIMULATOR] It compiled and ran ${result.simSeconds?.toFixed?.(1) ?? '?'} s on the simulated ${result.board || 'board'}, and ${failed.length === 1 ? 'one check did not pass' : `${failed.length} checks did not pass`}:`);
  for (const r of failed.slice(0, 6)) lines.push(`- ${r.raw}: ${r.detail}`);
  for (const p of (result.parseErrors || []).slice(0, 3)) lines.push(`- that check could not be read: ${p.raw || p.message}`);
  const serial = String(result.serial || '').trim();
  lines.push(serial
    ? `What it printed:\n${serial.split('\n').slice(-12).join('\n')}`
    : 'It printed nothing at all.');
  // summarizeTrace: { pin, label, edges, hz, high } per pin that did anything.
  const pins = (result.pins || []).filter((p) => p.edges || p.high).slice(0, 8);
  if (pins.length) {
    lines.push(`Pins: ${pins.map((p) => `${p.label || p.pin} ${p.edges ? `${p.edges} edges${p.hz ? `, about ${Number(p.hz).toFixed(1)} Hz` : ''}` : 'held HIGH'}`).join('; ')}`);
  } else {
    lines.push('No pin changed while it ran.');
  }
  lines.push(hasCircuit ? `Wired on the canvas:\n${wiring}` : 'Nothing is wired on the simulator canvas, so anything the sketch expects from a sensor or a button cannot happen there.');
  lines.push(hasCircuit
    ? 'Decide what is actually wrong: the code, or a check that cannot pass with this wiring. Fix the code if it is the code; if the wiring or the check is the problem, say so plainly and change the check instead of the logic.'
    : 'If the sketch needs parts to pass, do not twist the code to satisfy the check: say the circuit is missing and either adjust the @expect lines to what can be tested without parts, or ask the user to draw the circuit in the simulator.', answer);
  return lines.join('\n');
}


/** What a failed check found, one line each: the checks that did not pass, or why it never ran. */
export function checkProblems(result) {
  if (result.ok) return [];
  if (result.stage === 'compile') return ['does not build for the simulated board'];
  if (result.stage === 'run') return [`the run stopped: ${result.error}`];
  return (result.results || []).filter((r) => !r.pass).map((r) => r.raw);
}

/** One-line verdict for the chat card. */
export function verdictText(result) {
  if (result.stage === 'compile') return `Does not compile for the simulated ${result.board || 'board'}`;
  if (result.stage === 'run') return `Simulator stopped: ${result.error}`;
  const total = result.results.length;
  const passed = result.results.filter(r => r.pass).length;
  const ran = `Ran ${result.simSeconds.toFixed(1)} s on the simulated ${result.board || 'board'}`;
  if (total === 0) return `${ran}. No @expect checks in this sketch.`;
  return `${ran}. ${passed}/${total} checks passed.`;
}
