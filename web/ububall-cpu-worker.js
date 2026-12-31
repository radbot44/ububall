'use strict';
importScripts('ubu.js', 'ability.js', 'editions.js', 'ububall-physics.js', 'ububall-rules.js', 'ububall-match.js');
// The CPU search gets its own load of the physics and match scripts. Real turns pass these functions
// differently shaped bodies than the search does, and sharing one compiled copy slows the search a lot.
const playPhysics = self.ububallPhysics, playMatch = self.ububallMatch;
importScripts('ububall-physics.js', 'ububall-match.js', 'ububall-cpu.js');
self.ububallPhysics = playPhysics;
self.ububallMatch = playMatch;
importScripts('ububall-replay.js', 'ububall-sim.js');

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
  return ['ububall-net-custom.bin', 'ububall-net.bin'];
}
async function loadNeuralModel(rules) {
  for (const file of modelFiles(rules)) {
    const model = await loadWeights(file);
    if (model && ububallCPU.modelSupportsRules(model, rules)) return { file, model };
  }
  return null;
}

let latestPlanId = 0, queue = Promise.resolve();
const cancelledJobs = new Set();
const cancelListeners = new Map();
const isPlanCancelled = id => id !== undefined && (cancelledJobs.has(id) || latestPlanId > id);
const isMatchCancelled = id => id !== undefined && cancelledJobs.has(id);
const withId = (id, payload) => id !== undefined ? { id, ...payload } : payload;

function onJobCancel(id, fn) {
  if (id === undefined) return () => {};
  let set = cancelListeners.get(id);
  if (!set) { set = new Set(); cancelListeners.set(id, set); }
  set.add(fn);
  return () => {
    const cur = cancelListeners.get(id);
    if (!cur) return;
    cur.delete(fn);
    if (!cur.size) cancelListeners.delete(id);
  };
}

// Partner half of a two-worker Real-mode tournament match: plans one team per turn over a direct
// worker-to-worker MessageChannel port while the lead worker plans the other team simultaneously.
function servePartner(jobId, port) {
  if (!port) {
    self.postMessage(withId(jobId, { partnerDone: true }));
    return Promise.resolve();
  }
  if (isMatchCancelled(jobId)) {
    cancelledJobs.delete(jobId);
    try { port.close?.(); } catch {}
    self.postMessage(withId(jobId, { partnerDone: true }));
    return Promise.resolve();
  }
  return new Promise(resolve => {
    let closed = false, turnQueue = Promise.resolve();
    const finish = () => {
      if (closed) return;
      closed = true;
      unsub();
      try { port.onmessage = port.onmessageerror = null; port.close?.(); } catch {}
      turnQueue.finally(() => {
        if (jobId !== undefined) cancelledJobs.delete(jobId);
        self.postMessage(withId(jobId, { partnerDone: true }));
        resolve();
      });
    };
    const unsub = onJobCancel(jobId, finish);
    port.onmessageerror = finish;
    port.onmessage = ({ data: req }) => {
      if (!req || req.close || isMatchCancelled(jobId)) { finish(); return; }
      turnQueue = turnQueue.then(async () => {
        if (closed || isMatchCancelled(jobId)) {
          try { port.postMessage({ reqId: req.reqId, cancelled: true }); } catch {}
          return;
        }
        try {
          let cfg = req.config || {};
          if ((cfg.level === 'ballistic' || cfg.nn) && !cfg.nnModel) {
            const found = await loadNeuralModel(req.state.rules);
            if (closed || isMatchCancelled(jobId)) {
              try { port.postMessage({ reqId: req.reqId, cancelled: true }); } catch {}
              return;
            }
            if (found) cfg = { ...cfg, nnModel: found.model };
          }
          const planCfg = jobId !== undefined ? { ...cfg, shouldCancel: () => closed || isMatchCancelled(jobId) } : cfg;
          const res = typeof ububallCPU.planAsync === 'function'
            ? await ububallCPU.planAsync(req.state, req.team ?? 1, planCfg)
            : ububallCPU.plan(req.state, req.team ?? 1, planCfg);
          if (closed || res?.cancelled || isMatchCancelled(jobId)) {
            try { port.postMessage({ reqId: req.reqId, cancelled: true }); } catch {}
            return;
          }
          port.postMessage({ reqId: req.reqId, plans: res.plans });
        } catch {
          try { port.postMessage({ reqId: req.reqId, error: true }); } catch {}
        }
      });
    };
  });
}

// A whole CPU-vs-CPU match for a tournament's Real mode (shared/ububall-sim.js): `match` is the
// tournament's matchSetup; answers with the result and the match's .ububall replay file. When paired
// with a `partnerPort`, Side 0 plans here while Side 1 plans concurrently on the partner worker.
async function runMatch({ rules, teams, cpu, seed, names }, { id, partnerPort = null } = {}) {
  const checkCancelled = () => isMatchCancelled(id);
  let portOpen = Boolean(partnerPort), reqSeq = 0;
  const pendingPartner = new Map();
  const failPartner = () => {
    if (!portOpen) return;
    portOpen = false;
    for (const [, pending] of pendingPartner) pending.resolve({ fallback: true });
    pendingPartner.clear();
    try { partnerPort.onmessage = partnerPort.onmessageerror = null; partnerPort.close?.(); } catch {}
  };
  if (partnerPort) {
    partnerPort.onmessage = ({ data: msg }) => {
      if (!msg || typeof msg.reqId !== 'number') return;
      const pending = pendingPartner.get(msg.reqId);
      if (!pending) return;
      pendingPartner.delete(msg.reqId);
      pending.resolve(msg);
    };
    partnerPort.onmessageerror = failPartner;
  }
  const closePartner = () => {
    if (!partnerPort) return;
    try { if (portOpen) partnerPort.postMessage({ close: true }); } catch {}
    portOpen = false;
    for (const [, pending] of pendingPartner) pending.resolve({ cancelled: true });
    pendingPartner.clear();
    try { partnerPort.onmessage = partnerPort.onmessageerror = null; partnerPort.close?.(); } catch {}
  };
  const unsubCancel = onJobCancel(id, () => {
    for (const [, pending] of pendingPartner) pending.resolve({ cancelled: true });
    pendingPartner.clear();
  });

  try {
    if (checkCancelled()) return { cancelled: true };
    rules = ububallMatch.checkRules(rules);
    const needsNeural = entry => entry === 'ballistic' || (typeof entry === 'object' && entry !== null && (entry.level === 'ballistic' || Boolean(entry.nn)) && !entry.nnModel);
    const found = cpu.some(needsNeural) ? await loadNeuralModel(rules) : null;
    if (checkCancelled()) return { cancelled: true };

    const baseCfg = side => {
      const entry = cpu[side];
      if (typeof entry === 'object' && entry) {
        if ((entry.level === 'ballistic' || entry.nn) && !entry.nnModel) {
          return found ? { ...entry, nnModel: found.model } : { ...entry, level: entry.level === 'ballistic' ? 'god' : entry.level, nn: false };
        }
        return { ...entry };
      }
      if (entry === 'ballistic') return found ? { level: 'ballistic', nnModel: found.model } : { level: 'god' };
      return { level: entry };
    };
    const localPlan = async (state, team, turnSeed, history) => {
      if (checkCancelled()) return null;
      const cfg = {
        ...baseCfg(team),
        seed: turnSeed,
        ...(history.length ? { history } : {}),
        ...(id !== undefined ? { shouldCancel: checkCancelled } : {})
      };
      const res = id !== undefined && typeof ububallCPU.planAsync === 'function'
        ? await ububallCPU.planAsync(state, team, cfg)
        : ububallCPU.plan(state, team, cfg);
      if (!res || res.cancelled || checkCancelled()) return null;
      return res.plans;
    };
    const partnerPlan = async (state, team, turnSeed, history) => {
      if (checkCancelled()) return null;
      if (!portOpen || typeof cpu[team] === 'function') return localPlan(state, team, turnSeed, history);
      const rawSide = cpu[team];
      const { nnModel: _omitModel, ...restSide } = typeof rawSide === 'object' && rawSide ? rawSide : { level: rawSide };
      const wireBase = restSide.level === 'ballistic' && !found ? { ...restSide, level: 'god', nn: false } : restSide;
      const reqId = ++reqSeq;
      let msg;
      try {
        const reply = new Promise(resolve => pendingPartner.set(reqId, { resolve }));
        partnerPort.postMessage({
          reqId,
          state,
          team,
          config: { ...wireBase, seed: turnSeed, ...(history.length ? { history } : {}) }
        });
        msg = await reply;
      } catch {
        pendingPartner.delete(reqId);
        failPartner();
        return localPlan(state, team, turnSeed, history);
      }
      if (checkCancelled() || msg?.cancelled) return null;
      if (Array.isArray(msg?.plans)) return msg.plans;
      failPartner();
      return localPlan(state, team, turnSeed, history);
    };

    const sidePlanners = [
      typeof cpu[0] === 'function' ? cpu[0] : (st, tm, sd, hist) => localPlan(st, tm, sd, hist),
      typeof cpu[1] === 'function' ? cpu[1] : (st, tm, sd, hist) => partnerPlan(st, tm, sd, hist)
    ];
    const match = ububallSim.create({ rules, teams, cpu: sidePlanners, seed, record: { names } });
    const replay = match.result().replay;
    self.postMessage(withId(id, { live: { ...replay, turns: [] } }));
    while (!match.done) {
      if (checkCancelled()) return { cancelled: true };
      const prevTurns = replay.turns.length;
      const progressed = typeof match.stepAsync === 'function' ? await match.stepAsync() : match.step();
      if (checkCancelled()) return { cancelled: true };
      if (replay.turns.length > prevTurns) self.postMessage(withId(id, { turn: replay.turns.at(-1) }));
      if (!progressed) break;
    }
    if (checkCancelled()) return { cancelled: true };
    const result = match.result();
    return {
      result: { scores: result.scores, winner: result.winner, turns: result.turns, capped: result.capped },
      file: await ububallReplay.write(result.replay)
    };
  } finally {
    unsubCancel();
    closePartner();
    if (id !== undefined) cancelledJobs.delete(id);
  }
}

async function handlePlan(data) {
  const id = data.id;
  if (isPlanCancelled(id)) {
    cancelledJobs.delete(id);
    if (id !== undefined) self.postMessage({ id, cancelled: true });
    return;
  }
  try {
    const physics = typeof ububallPhysics === 'object' && ububallPhysics ? ububallPhysics : ububallCPU.physics;
    const targetState = data.advance
      ? ububallMatch.advanceTurnState(physics, data.state, data.advance.plans, data.advance.skaters)
      : data.state;
    if (isPlanCancelled(id)) {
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
      if (isPlanCancelled(id)) {
        if (id !== undefined) self.postMessage({ id, cancelled: true });
        return;
      }
      if (found) { config = { ...config, nnModel: found.model }; modelFile = found.file; }
    }
    const planConfig = id !== undefined ? { ...config, shouldCancel: () => isPlanCancelled(id) } : config;
    const result = id !== undefined && typeof ububallCPU.planAsync === 'function'
      ? await ububallCPU.planAsync(targetState, data.team ?? 1, planConfig)
      : ububallCPU.plan(targetState, data.team ?? 1, planConfig);
    if (result?.cancelled || isPlanCancelled(id)) {
      if (id !== undefined) self.postMessage({ id, cancelled: true });
      return;
    }
    if (modelFile && result.diagnostics?.nn) result.diagnostics.model = modelFile;
    // The UI can reject a speculative plan without simulating the turn a second time.
    if (data.advance) {
      const { turn, clock, roundTurns, scores, bodies } = targetState;
      result.projection = {
        turn, clock, roundTurns, scores,
        bodies: bodies.map(({ x, y, vx, vy, omega, meter, stunned, carded, superActive, holding }) =>
          ({ x, y, vx, vy, omega, meter, stunned, carded, superActive, holding }))
      };
    }
    self.postMessage(withId(id, { result }));
  } finally {
    if (id !== undefined) cancelledJobs.delete(id);
  }
}

self.onmessage = ({ data }) => {
  if (!data) return Promise.resolve();
  if (data.cancel !== undefined) {
    cancelledJobs.add(data.cancel);
    const listeners = cancelListeners.get(data.cancel);
    if (listeners) for (const fn of [...listeners]) fn();
    return Promise.resolve();
  }
  if (!data.match && !data.partnerPort && !data.checkNeuralWeights && Number.isInteger(data.id) && data.id > latestPlanId) {
    latestPlanId = data.id;
  }
  queue = queue.then(async () => {
    try {
      if (data.partnerPort && !data.match) {
        await servePartner(data.id, data.partnerPort);
        return;
      }
      if (data.match) {
        const out = await runMatch(data.match, { id: data.id, partnerPort: data.partnerPort || null });
        self.postMessage(withId(data.id, out));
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
