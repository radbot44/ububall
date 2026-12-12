/* One public snapshot per turn; private super arming and human arrows are excluded. */
(function(root) {
  'use strict';
  const noop = () => {};
  const TIMEOUT_MS = 10000;
  function createCPUClient(makeWorker = () => new Worker('ububall-cpu-worker.js')) {
    // A single warm worker stays pooled across finished plans and soft cancellations so its scripts stay
    // loaded, V8 JIT stays optimized, and loaded Ballistic weights stay cached. Only releaseIdle(),
    // dispose(), a worker error, or a timeout terminates and replaces the worker.
    let pool = null, busy = false, drainTimer = 0, nextId = 0;
    let softCancel = noop, hardCancel = noop, disposed = false;

    const clearDrain = () => {
      if (drainTimer) { clearTimeout(drainTimer); drainTimer = 0; }
    };
    const dropPool = (w = pool) => {
      clearDrain();
      if (!w) return;
      if (pool === w) { pool = null; busy = false; }
      w.onmessage = w.onerror = w.onmessageerror = noop;
      w.terminate();
    };
    const parkDraining = w => {
      if (!w || w !== pool || disposed) { dropPool(w); return; }
      clearDrain();
      busy = true;
      w.onmessage = () => {
        if (pool !== w) return;
        clearDrain();
        busy = false;
        w.onmessage = noop;
      };
      w.onerror = w.onmessageerror = () => dropPool(w);
      drainTimer = setTimeout(() => dropPool(w), TIMEOUT_MS);
    };

    return {
      cancel() { softCancel(false); },
      releaseIdle() { hardCancel(); dropPool(); },
      dispose() { disposed = true; hardCancel(); dropPool(); },
      // Whether a Ballistic model covers `rules` (resolved match rules).
      hasNeuralWeights(rules) {
        return new Promise(resolve => {
          let worker, timer, done = false, fromPool = false;
          const finish = (available, keep = false) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            const reuse = keep && !disposed && (fromPool ? pool === worker : (!pool && softCancel === noop));
            if (worker) {
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = reuse ? () => { if (pool === worker) dropPool(worker); } : noop;
            }
            if (reuse) {
              pool = worker;
              busy = false;
            } else if (fromPool) {
              dropPool(worker);
            } else {
              worker?.terminate();
            }
            resolve(available);
          };
          const failed = () => finish(false, false);
          try {
            if (pool && !busy && softCancel === noop) {
              worker = pool;
              fromPool = true;
              busy = true;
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
      plan(state, config, team = 1, advance = null) {
        softCancel(true);
        return new Promise(resolve => {
          let snapshot, nextAdvance;
          try {
            snapshot = structuredClone(state);
            for (const b of snapshot.bodies) b.superArm = false;
            nextAdvance = advance ? structuredClone(advance) : null;
          } catch {
            resolve({ error: true });
            return;
          }
          const id = ++nextId;
          let worker, timer, done = false;
          const finish = (value, mode = 'hard') => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            softCancel = hardCancel = noop;
            if (mode === 'keep' && !disposed && worker) {
              pool = worker;
              busy = false;
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = () => { if (pool === worker) dropPool(worker); };
            } else if (mode === 'soft-standby' && !disposed && worker) {
              try { worker.postMessage({ cancel: id }); } catch { dropPool(worker); resolve(value); return; }
              parkDraining(worker);
            } else if (mode === 'soft-supersede' && !disposed && worker) {
              // Keep `pool` warm for the replacement plan call about to claim it on this turn.
              pool = worker;
              busy = true;
              worker.onmessage = worker.onmessageerror = noop;
              worker.onerror = () => { if (pool === worker) dropPool(worker); };
            } else {
              dropPool(worker);
            }
            resolve(value);
          };
          softCancel = superseding => finish(null, superseding ? 'soft-supersede' : 'soft-standby');
          hardCancel = () => finish(null, 'hard');
          const failed = () => finish({ error: true }, 'hard');
          try {
            clearDrain();
            worker = pool || (pool = makeWorker());
            busy = true;
            worker.onmessage = ({ data }) => {
              if (data?.id !== undefined && data.id !== id) return;
              if (data?.cancelled) return;
              if (data?.result) finish(data.result, 'keep');
              else failed();
            };
            worker.onerror = failed;
            worker.onmessageerror = failed;
            timer = setTimeout(failed, TIMEOUT_MS);
            worker.postMessage(nextAdvance ? { id, state: snapshot, config, team, advance: nextAdvance } : { id, state: snapshot, config, team });
          } catch { failed(); }
        });
      }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = createCPUClient;
  else root.createCPUClient = createCPUClient;
})(globalThis);
