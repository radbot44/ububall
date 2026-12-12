/* Tournaments on this device (docs/tournaments.md): each tournament's record (shared/ububall-tournament.js)
   and the replays of its real-engine matches, in their own IndexedDB database so the replay library's
   latest-25 limit never touches them. Deleting a tournament deletes its replays with it. */
(function(root) {
  'use strict';
  // Tournaments in progress a device keeps at once; a new one past this asks to delete one first.
  const MAX_IN_PROGRESS = 20;

  let db = null;
  function open() {
    if (!db) {
      db = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined' || !indexedDB) { reject(new Error('Tournaments cannot be saved in this browser.')); return; }
        const request = indexedDB.open('ububall-tournaments', 1);
        request.onupgradeneeded = () => {
          const handle = request.result;
          handle.createObjectStore('tournaments', { keyPath: 'id', autoIncrement: true });
          handle.createObjectStore('replays', { keyPath: 'id', autoIncrement: true }).createIndex('tournament', 'tournament');
        };
        request.onsuccess = () => {
          const handle = request.result;
          handle.onversionchange = () => { handle.close(); db = null; };
          handle.onclose = () => { db = null; };
          resolve(handle);
        };
        request.onerror = () => reject(request.error || new Error('Tournaments cannot be saved in this browser.'));
        request.onblocked = () => reject(new Error('Tournament storage is busy in another tab.'));
      }).catch(error => { db = null; throw error; });
    }
    return db;
  }
  // Runs `work` in one transaction over `stores`; resolves with what work returns (a request's result, or a value).
  async function run(stores, mode, work) {
    let handle = await open(), tx;
    try { tx = handle.transaction(stores, mode); }
    catch { db = null; handle = await open(); tx = handle.transaction(stores, mode); }
    const out = work(...[].concat(stores).map(name => tx.objectStore(name)));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out?.value);
      tx.onerror = tx.onabort = () => reject(tx.error || out?.error || new Error('Tournament not saved.'));
    });
  }

  const store = {
    MAX_IN_PROGRESS,
    // Every tournament, most recently played first.
    all: () => run('tournaments', 'readonly', s => s.getAll()).then(list => list.sort((a, b) => b.updated - a.updated)),
    get: id => run('tournaments', 'readonly', s => s.get(id)),
    // Saves a new tournament, sets its id and resolves with it; refuses (error.code 'full') past the in-progress cap.
    add: t => run('tournaments', 'readwrite', s => {
      const out = { value: null, error: null };
      s.getAll().onsuccess = event => {
        if (event.target.result.filter(x => !x.finished).length >= MAX_IN_PROGRESS) {
          out.error = Object.assign(new Error(`Up to ${MAX_IN_PROGRESS} tournaments can be in progress. Delete one to start another.`), { code: 'full' });
          s.transaction.abort();
          return;
        }
        s.add(t).onsuccess = e => { t.id = out.value = e.target.result; };
      };
      return out;
    }),
    // Saves a tournament's changes (after each result).
    put: t => run('tournaments', 'readwrite', s => s.put(t)),
    // Deletes a tournament and every replay of it.
    remove: id => run(['tournaments', 'replays'], 'readwrite', (tournaments, replays) => {
      tournaments.delete(id);
      replays.index('tournament').openKeyCursor(IDBKeyRange.only(id)).onsuccess = event => {
        const cursor = event.target.result;
        if (cursor) { replays.delete(cursor.primaryKey); cursor.continue(); }
      };
    }),
    // Keeps a match's replay (the .ububall file from ububallReplay.write) and resolves with its id.
    addReplay: (tournament, file) => run('replays', 'readwrite', s => s.add({ tournament, file, saved: Date.now() })),
    replay: id => run('replays', 'readonly', s => s.get(id))
  };

  root.ububallTournamentStore = store;
})(globalThis);
