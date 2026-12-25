// One EmbedBench task answered by the app's own agent: its tools, its compile
// loop, its knowledge, without the window. embedbench.mjs starts one process
// per task and variant, with the scratch sketchbook in the environment, so a
// library the agent installs never reaches the user's own.
//
//   node scripts/bench-agent.cjs job.json
//
// job: { app, cli, cache, model, message, fqbn, circuit, sketch, out, reference? }.
// `app` is the checkout whose agent runs, so an older version can be measured
// with the same tasks. With `reference`, a stand-in for the model writes that
// sketch: the whole loop, for free.
const fs = require('fs');
const path = require('path');

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const from = (file) => require(path.join(job.app, 'src/main/services', file));
const Agent = from('ai/agent.js');
const service = from('arduinoService.js');
const ArduinoService = service.ArduinoService || service;

const usage = { input: 0, output: 0, rounds: 0 };
const tools = [];

/** The stand-in: writes the reference sketch, then says it is done. */
function standIn(sketch) {
  let turn = 0;
  return class {
    name = 'bench';
    model = 'reference';
    validateApiKey() { return true; }
    getAvailableModels() { return ['reference']; }
    async chat() {
      return turn++ === 0
        ? { content: null, toolCalls: [{ id: 'c1', name: 'set_editor_code', arguments: { code: sketch } }], usage: {} }
        : { content: 'Done.', toolCalls: [], usage: {} };
    }
  };
}

(async () => {
  const arduino = new ArduinoService({ cliPath: job.cli, cacheDir: job.cache });
  const agent = new Agent(arduino, { isConnected: false, disconnect: async () => {} }, null);
  agent.providers.set('bench', job.reference ? standIn(job.reference) : from('ai/providers/openaiProvider.js'));
  agent.setProvider('bench', job.reference ? 'none' : process.env.OPENAI_API_KEY, job.model);
  const provider = agent.currentProvider;
  const chat = provider.chat.bind(provider);
  provider.chat = async (...args) => {
    const answer = await chat(...args);
    usage.rounds++;
    usage.input += answer.usage?.inputTokens || 0;
    usage.output += answer.usage?.outputTokens || 0;
    return answer;
  };

  let rev = 0;
  const read = () => fs.readFileSync(job.sketch, 'utf8');
  const write = async (code) => { fs.writeFileSync(job.sketch, code); rev++; };
  const run = agent.toolExecutor.execute.bind(agent.toolExecutor);
  agent.toolExecutor.execute = async (call) => { tools.push(call.name); return run(call); };
  agent.toolExecutor.setUICallbacks({
    getEditorCode: async () => read(),
    getSketchCode: async () => read(),
    setEditorCode: write,
    setSketchCode: write,
    getEditorRev: async () => rev,
    saveSketch: async () => job.sketch,
    getCurrentSketchPath: async () => job.sketch,
    getSelectedBoard: async () => job.fqbn,
    getSelectedPort: async () => null,
    getLastCompileResult: async () => null,
    getCircuit: async () => job.circuit,
    confirmUpload: async () => false,
  });
  arduino.pinInspector = () => agent.toolExecutor.checkPins();
  arduino.sketchLinter = () => agent.toolExecutor.lintSketch(null, { built: true });

  const context = { hasFileOpen: true, selectedBoard: job.fqbn, currentSketchPath: job.sketch, circuit: job.circuit, projectFiles: [path.basename(job.sketch)] };
  let result = {};
  let error = null;
  try { result = await agent.processQuery(job.message, context, 'agent'); } catch (e) { error = e.message; }
  fs.writeFileSync(job.out, JSON.stringify({ error, code: read(), response: result.response || '', warning: result.warning || null, usage, tools }));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
