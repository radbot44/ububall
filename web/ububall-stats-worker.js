'use strict';
importScripts('ububall-physics.js', 'ububall-rules.js', 'ububall-match.js', 'ububall-replay.js');

self.onmessage = ({ data }) => {
  const id = data?.id;
  try {
    const stats = ububallReplay.stats(data.replay);
    const transfer = Array.isArray(stats.trails)
      ? [...new Set(stats.trails.map(t => t.samples?.buffer).filter(Boolean))]
      : [];
    self.postMessage({ id, stats }, transfer);
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  }
};
