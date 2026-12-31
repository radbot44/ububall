/* One public snapshot per turn; private super arming and human arrows are excluded. */
(function(root) {
  'use strict';
  const noop = () => {};
  const TIMEOUT_MS = 10000;
  function createCPUClient(makeWorker = () => new Worker('ububall-cpu-worker.js'), { maxWorkers = 2 } = {}) {
    // Lazily pools up to two warm workers so one-CPU games spawn only a single worker, while two-CPU
    // matches (CPU vs CPU, mixed human+CPU vs CPU, or two mixed sides) plan both teams in parallel and
    // keep each worker's loaded scripts, V8 JIT, and Ballistic weights warm across turns and soft cancels.
    const cap = Math.max(1, Number.isInteger(maxWorkers) ? maxWorkers : 2);
    const slots = [];
    let nextId = 0, disposed = false;

    const makeSlot = worker => ({
      worker,
      busy: false,
      active: false,
      team: null,
      drainTimer: 0,
      softCancel: noop,
      hardCancel: noop
    });
    const clearDrain = slot => {
      if (slot?.drainTimer) { clearTimeout(slot.drainTimer); slot.drainTimer = 0; }
    };
    const dropSlot = slot => {
      if (!slot) return;
      clearDrain(slot);
      const idx = slots.indexOf(slot);
      if (idx >= 0) slots.splice(idx, 1);
      slot.busy = slot.active = false;
      slot.team = null;
      slot.softCancel = slot.hardCancel = noop;
      if (slot.worker) {
        slot.worker.onmessage = slot.worker.onerror = slot.worker.onmessageerror = noop;
        slot.worker.terminate();
      }
    };
    const parkDraining = slot => {
      if (!slot?.worker || disposed || !slots.includes(slot)) { dropSlot(slot); return; }
      clearDrain(slot);
      slot.busy = true;
      slot.active = false;
      slot.team = null;
      slot.softCancel = slot.hardCancel = noop;
      slot.worker.onmessage = () => {
        if (!slots.includes(slot)) return;
        clearDrain(slot);
        slot.busy = false;
        slot.worker.onmessage = noop;
      };
      slot.worker.onerror = slot.worker.onmessageerror = () => dropSlot(slot);
      slot.drainTimer = setTimeout(() => dropSlot(slot), TIMEOUT_MS);
    };

    return {
      timeoutMs: TIMEOUT_MS,
      cancel(team) {
        for (const s of [...slots]) {
          if (!s.active) continue;
          if (team === undefined || team === null || s.team === team) s.softCancel(false);
        }
      },
      releaseIdle() {
        for (const s of [...slots]) s.hardCancel();
        for (const s of [...slots]) dropSlot(s);
      },
      dispose() {
        disposed = true;
        for (const s of [...slots]) s.hardCancel();
        for (const s of [...slots]) dropSlot(s);
      },
      // Whether a Ballistic model covers `rules` (resolved match rules).
      hasNeuralWeights(rules) {
        return new Promise(resolve => {
          let worker, timer, done = false, fromSlot = null;
          const finish = (available, keep = false) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (fromSlot) {
              if (keep && !disposed && slots.includes(fromSlot)) {
                fromSlot.busy = false;
                worker.onmessage = worker.onmessageerror = noop;
                worker.onerror = () => dropSlot(fromSlot);
              } else {
                dropSlot(fromSlot);
              }
            } else if (keep && !disposed && slots.length === 0 && worker) {
              const slot = makeSlot(worker);
              slots.push(slot);
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = () => dropSlot(slot);
            } else if (worker) {
              worker.onmessage = worker.onerror = worker.onmessageerror = noop;
              worker.terminate();
            }
            resolve(available);
          };
          const failed = () => finish(false, false);
          try {
            const idleSlot = !disposed ? slots.find(s => !s.busy && !s.active) : null;
            if (idleSlot) {
              fromSlot = idleSlot;
              idleSlot.busy = true;
              worker = idleSlot.worker;
            } else {
              worker = makeWorker();
            }
            worker.onmessage = ({ data }) => finish(data?.hasNeuralWeights === true, true);
            worker.onerror = worker.onmessageerror = failed;
            timer = setTimeout(failed, TIMEOUT_MS);
            worker.postMessage({ checkNeuralWeights: true, rules });
          } catch { failed(); }
        });
      },
      plan(state, config, team = 1, advance = null, timeoutMs = TIMEOUT_MS) {
        return new Promise(resolve => {
          if (disposed) { resolve(null); return; }
          let snapshot, nextAdvance;
          try {
            snapshot = structuredClone(state);
            for (const b of snapshot.bodies) b.superArm = false;
            nextAdvance = advance ? structuredClone(advance) : null;
          } catch {
            resolve({ error: true });
            return;
          }
          // Supersede only an in-flight search for the same team so the opposing team can keep searching in parallel.
          let slot = slots.find(s => s.active && s.team === team) || null;
          if (slot) slot.softCancel(true);
          if (!slot || !slots.includes(slot)) {
            slot = slots.find(s => !s.busy && !s.active) ||
              slots.find(s => !s.active && s.drainTimer !== 0) ||
              null;
          }
          if (!slot && slots.length >= cap) {
            slot = slots[0];
            slot?.softCancel(true);
            if (slot && !slots.includes(slot)) slot = null;
          }
          const id = ++nextId;
          let timer, done = false;
          const finish = (value, mode = 'hard') => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (slot) {
              slot.active = false;
              slot.team = null;
              slot.softCancel = slot.hardCancel = noop;
            }
            const worker = slot?.worker;
            if (mode === 'keep' && !disposed && slot && worker && slots.includes(slot)) {
              slot.busy = false;
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = () => dropSlot(slot);
            } else if (mode === 'soft-standby' && !disposed && slot && worker && slots.includes(slot)) {
              try { worker.postMessage({ cancel: id }); } catch { dropSlot(slot); resolve(value); return; }
              parkDraining(slot);
            } else if (mode === 'soft-supersede' && !disposed && slot && worker && slots.includes(slot)) {
              slot.busy = true;
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = () => dropSlot(slot);
            } else {
              dropSlot(slot);
            }
            resolve(value);
          };
          const failed = () => finish({ error: true }, 'hard');
          try {
            if (!slot) {
              slot = makeSlot(makeWorker());
              slots.push(slot);
            }
            clearDrain(slot);
            slot.busy = true;
            slot.active = true;
            slot.team = team;
            slot.softCancel = superseding => finish(null, superseding ? 'soft-supersede' : 'soft-standby');
            slot.hardCancel = () => finish(null, 'hard');
            const worker = slot.worker;
            worker.onmessage = ({ data }) => {
              if (data?.id !== undefined && data.id !== id) return;
              if (data?.cancelled) return;
              if (data?.result) finish(data.result, 'keep');
              else failed();
            };
            worker.onerror = failed;
            worker.onmessageerror = failed;
            timer = setTimeout(() => finish({ error: true, reason: 'timeout' }, 'hard'), timeoutMs);
            worker.postMessage(nextAdvance ? { id, state: snapshot, config, team, advance: nextAdvance } : { id, state: snapshot, config, team });
          } catch { failed(); }
        });
      }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = createCPUClient;
  else root.createCPUClient = createCPUClient;
})(globalThis);
