'use strict';
importScripts('ubu.js', 'ububall-physics.js', 'ububall-rules.js', 'ububall-match.js', 'ububall-cpu.js', 'ububall-replay.js', 'ububall-sim.js');

// Keep individual models cached so a worker can plan for either mode.
const weightFiles = new Map();
function loadWeights(file) {
  if (!weightFiles.has(file)) {
    weightFiles.set(file, fetch(`assets/${file}`)
      .then(res => (res.ok ? res.arrayBuffer() : null))
      .then(buf => ububallCPU.parseWeights(buf))
      .catch(() => null));
  }
  return weightFiles.get(file);
}

// The standard 3v3 game uses its Standard or Pulse specialist, then the general v2 model, then the
// custom model; other rules use the custom model when its declared capabilities cover them.
function modelFiles(rules) {
  if (ububallCPU.modelSupportsRules({ format: ububallCPU.NN_FORMAT }, rules)) {
    const specialist = ububallMatch.timedTurns(rules) ? 'ububall-net-pulse.bin' : 'ububall-net-standard.bin';
    return [specialist, 'ububall-net.bin', 'ububall-net-custom.bin'];
  }
  return ['ububall-net-custom.bin'];
}
async function loadNeuralModel(rules) {
  for (const file of modelFiles(rules)) {
    const model = await loadWeights(file);
    if (model && ububallCPU.modelSupportsRules(model, rules)) return { file, model };
  }
  return null;
}

// A whole CPU-vs-CPU match for a tournament's Real mode (shared/ububall-sim.js): `match` is the
// tournament's matchSetup; answers with the result and the match's .ububall replay file. On the way it
// posts { live } (the replay with no turns yet), then each { turn } as it resolves, so the match can be
// watched on the rink while it sims.
async function runMatch({ rules, teams, cpu, seed, names }) {
  rules = ububallMatch.checkRules(rules);
  const found = cpu.includes('ballistic') ? await loadNeuralModel(rules) : null;
  const planners = cpu.map(level => level === 'ballistic' && found ? { level, nnModel: found.model } : level === 'ballistic' ? 'god' : level);
  const match = ububallSim.create({ rules, teams, cpu: planners, seed, record: { names } });
  const replay = match.result().replay;
  self.postMessage({ live: { ...replay, turns: [] } });
  while (!match.done) {
    match.step();
    self.postMessage({ turn: replay.turns.at(-1) });
  }
  const result = match.result();
  return { result: { scores: result.scores, winner: result.winner, turns: result.turns, capped: result.capped }, file: await ububallReplay.write(result.replay) };
}

let latestPlanId = 0, queue = Promise.resolve();
const cancelledJobs = new Set();
const isJobCancelled = id => id !== undefined && (cancelledJobs.has(id) || latestPlanId > id);
const withId = (id, payload) => id !== undefined ? { id, ...payload } : payload;

async function handlePlan(data) {
  const id = data.id;
  if (isJobCancelled(id)) {
    cancelledJobs.delete(id);
    if (id !== undefined) self.postMessage({ id, cancelled: true });
    return;
  }
  try {
    const physics = typeof ububallPhysics === 'object' && ububallPhysics ? ububallPhysics : ububallCPU.physics;
    const targetState = data.advance
      ? ububallMatch.advanceTurnState(physics, data.state, data.advance.plans, data.advance.skaters)
      : data.state;
    if (isJobCancelled(id)) {
      if (id !== undefined) self.postMessage({ id, cancelled: true });
      return;
    }
    if (!targetState) {
      self.postMessage(withId(id, { result: { ended: true } }));
      return;
    }
    let config = data.config, modelFile = null;
    if ((config?.level === 'ballistic' || config?.nn) && !config.nnModel) {
      const found = await loadNeuralModel(targetState.rules);
      if (isJobCancelled(id)) {
        if (id !== undefined) self.postMessage({ id, cancelled: true });
        return;
      }
      if (found) { config = { ...config, nnModel: found.model }; modelFile = found.file; }
    }
    const planConfig = id !== undefined ? { ...config, shouldCancel: () => isJobCancelled(id) } : config;
    const result = id !== undefined && typeof ububallCPU.planAsync === 'function'
      ? await ububallCPU.planAsync(targetState, data.team ?? 1, planConfig)
      : ububallCPU.plan(targetState, data.team ?? 1, planConfig);
    if (result?.cancelled || isJobCancelled(id)) {
      if (id !== undefined) self.postMessage({ id, cancelled: true });
      return;
    }
    if (modelFile && result.diagnostics?.nn) result.diagnostics.model = modelFile;
    self.postMessage(withId(id, { result }));
  } finally {
    if (id !== undefined) cancelledJobs.delete(id);
  }
}

self.onmessage = ({ data }) => {
  if (!data) return Promise.resolve();
  if (data.cancel !== undefined) {
    cancelledJobs.add(data.cancel);
    return Promise.resolve();
  }
  if (!data.match && !data.checkNeuralWeights && Number.isInteger(data.id) && data.id > latestPlanId) {
    latestPlanId = data.id;
  }
  queue = queue.then(async () => {
    try {
      if (data.match) {
        self.postMessage(await runMatch(data.match));
        return;
      }
      if (data.checkNeuralWeights) {
        const found = data.rules ? await loadNeuralModel(ububallMatch.checkRules(data.rules)) : null;
        self.postMessage(withId(data.id, { hasNeuralWeights: Boolean(found), model: found?.file ?? null }));
        return;
      }
      await handlePlan(data);
    } catch (error) {
      self.postMessage(withId(data.id, { error: error?.message || String(error) }));
    }
  });
  return queue;
};
