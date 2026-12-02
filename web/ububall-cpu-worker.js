'use strict';
importScripts('ubu.js', 'ububall-physics.js', 'ububall-rules.js', 'ububall-match.js', 'ububall-cpu.js');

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

self.onmessage = async ({ data }) => {
  try {
    if (data.checkNeuralWeights) {
      const found = data.rules ? await loadNeuralModel(ububallMatch.checkRules(data.rules)) : null;
      self.postMessage({ hasNeuralWeights: Boolean(found), model: found?.file ?? null });
      return;
    }
    let config = data.config, modelFile = null;
    if ((config?.level === 'ballistic' || config?.nn) && !config.nnModel) {
      const found = await loadNeuralModel(data.state.rules);
      if (found) { config = { ...config, nnModel: found.model }; modelFile = found.file; }
    }
    const result = ububallCPU.plan(data.state, data.team ?? 1, config);
    if (modelFile && result.diagnostics?.nn) result.diagnostics.model = modelFile;
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error?.message || String(error) });
  }
};
