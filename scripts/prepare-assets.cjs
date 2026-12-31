'use strict';
const { existsSync, mkdirSync, copyFileSync, readdirSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { buildSync } = require('esbuild');
const ota = require('./ota-manifest.cjs');
const { renderLegalPages } = require('./render-legal.cjs');
const root = resolve(__dirname, '..');
const target = join(root, 'dist', 'public');
const targetAssets = join(target, 'assets');
const requireOtaSignature = process.argv.includes('--require-ota-signature');

// Explicit public files only; repository contents and secrets are never an asset root.
const webFiles = [
  'arcade.js', 'arcade-online.js', 'arcade-panels.js', 'arcade.css', 'go-board.js', 'go-territory.js', 'chess-pieces.js',
  'go-cpu-worker.js', 'checkers-cpu-worker.js', 'chess-cpu-worker.js',
  'ububall.html', 'ububall-board.js', 'ububall.css', 'ububall-hud.css', 'ububall-hud.js', 'ububall-mould.js', 'ububall-pause.css', 'ububall-pause.js', 'ububall.js', 'ububall-webgl.js', 'ububall-material-trails.js', 'ububall-rink.js', 'ububall-first.js', 'ububall-presentation.js', 'ububall-playback.js', 'ububall-analysis.js', 'ububall-stats.js', 'ububall-paper.js', 'ububall-paper.css', 'ububall-replays.js', 'ububall-replays.css', 'ububall-results.js', 'ububall-results.css', 'ububall-lobby.js', 'ububall-lobby.css', 'ububall-panels.js', 'ububall-panels.css', 'ububall-screens.js', 'ububall-screens.css', 'ububall-cuts.js', 'ububall-cuts.css', 'ububall-blueprint.js', 'ububall-blueprint.css', 'ububall-speech.js', 'ububall-tour-map.js', 'ububall-mint.js', 'ububall-mint.css', 'ububall-tour.css', 'ububall-home.js', 'ububall-home.css', 'ububall-arcade.js', 'ububall-arcade.css', 'ububall-moulded.css', 'ububall-share.js', 'ububall-stats-worker.js', 'ububall-theater.js', 'ububall-viewer.js', 'ububall-viewer.css', 'ububall-bench.js', 'mp4.js', 'ububall-online.js', 'ububall-live.js', 'ububall-live.css', 'ububall-cpu-worker.js', 'ububall-cpu-client.js', 'ububall-rules-editor.js', 'ububall-tour.js', 'ububall-tour-sim.js', 'ububall-minirink.js', 'ububall-tour-lessons.js', 'ububall-tournament-store.js', 'ububall-tournament-ui.js',
  'redeem.js', 'pack-print.js', 'pack-studio.js', 'distribution.js', 'admin.html', 'admin-workspace.js', 'admin.js', 'admin-art.js', 'admin-designer.js', 'admin-audio.js', 'admin.css', 'index.html', 'platform.js', 'app.js', 'qr-code.js', 'site.css', 'site.js', 'site-header.js', 'ubu-avatar.js', 'pack-scene.js', 'ubu-card.js', 'starter.js', 'ubu-list.js', 'game-ui.js', 'ububall-activity.js',
  'voice.html', 'demo.html', 'demo.js', 'effects.html', 'effects.css', 'effects.js', 'auth-complete.html',
  'pack-toys.js', 'pack-wrappers.js', 'packs.html', 'packs.css', 'packs.js',
  'favicon.svg', 'favicon.ico', 'apple-touch-icon.png'
];
const sharedFiles = [
  'arcade-go.js', 'arcade-checkers.js', 'arcade-chess.js', 'arcade-room.js', 'arcade-cpu.js', 'checkers-cpu.js', 'chess-cpu.js',
  'pack-design.js', 'editions.js', 'ububall-rules.js', 'ububall-match.js', 'ububall-physics.js', 'ububall-replay.js', 'ububall-cpu.js', 'ubu.js', 'ubu-archetype.js', 'ubu-file.js', 'ubu-render.js', 'ubu-audio.js', 'rarity.js', 'ability.js', 'ububall-sim.js', 'ububall-tournament.js', 'ububall-team-words.js'
];
const optionalAssets = ['ububall-net-standard.bin', 'ububall-net-pulse.bin', 'ububall-net.bin', 'ububall-net-custom.bin']
  .filter(name => existsSync(join(root, 'web', 'assets', name)));
const assetFiles = [
  'ububall-social.png', 'ububall-invite.png', 'UburoomSans-OFL.txt',
  'uburoom-wordmark-brand.svg', 'uburoom-oomark-brand.svg', 'oomark-pattern.svg', 'ububall-logo.svg', 'ububall-logo-com.svg', 'halftone.svg', 'halftone-slate.svg', 'halftone-slate-14.svg', 'halftone-page.svg', 'UburoomSans-Variable.woff2', 'DMSans-Variable.woff2', 'DMSans-Variable-Italic.woff2', 'DMSans-OFL.txt',
  '00_stalwart.png', '01_knockout.png', '02_sticky.png', '03_cannonball.png',
  '04_magnet.png', '05_colossus.png', '06_shockwave.png', '07_ghost.png',
  ...optionalAssets
];
// These import packages or each other.
const bundledWeb = new Set(['distribution.js', 'qr-code.js', 'pack-wrappers.js']);
const bundledShared = new Set(['ubu.js', 'ubu-render.js', 'ubu-audio.js', 'ububall-physics.js', 'ububall-cpu.js']);

// The bench server serves the same files from where they are.
module.exports = { webFiles, sharedFiles, assetFiles, bundledWeb, bundledShared };
if (require.main !== module) return;

mkdirSync(targetAssets, { recursive: true });
// Remove files dropped from the lists so they are never served. The folder itself stays,
// keeping a running wrangler dev watching it.
const topFiles = [...webFiles, ...sharedFiles, 'terms.html', 'privacy.html', 'discord-sdk.js', 'discord-sdk.js.LEGAL.txt', 'discord-sdk.LICENSE.md', ota.MANIFEST_NAME, ota.SIGNATURE_NAME, 'assets'];
for (const name of readdirSync(target)) if (!topFiles.includes(name)) rmSync(join(target, name), { recursive: true, force: true });
for (const name of readdirSync(targetAssets)) if (!assetFiles.includes(name)) rmSync(join(targetAssets, name), { recursive: true, force: true });

for (const name of webFiles) {
  const source = join(root, 'web', name), outfile = join(target, name);
  if (bundledWeb.has(name)) {
    const notices = ['@liquid-js/qrcode-generator','fflate'].map(pkg =>
      readFileSync(join(root,'node_modules',pkg,'LICENSE'),'utf8').replaceAll('*/','* /'));
    buildSync({ entryPoints: [source], outfile, bundle: true, format: 'iife',
      banner: { js: '/*!\n' + notices.join('\n') + '\n*/' } });
  } else copyFileSync(source, outfile);
}
renderLegalPages(root, target);
for (const name of sharedFiles) {
  if (bundledShared.has(name)) {
    buildSync({ entryPoints: [join(root, 'shared', name)], outfile: join(target, name), bundle: true, format: 'iife', absWorkingDir: root });
  } else {
    copyFileSync(join(root, 'shared', name), join(target, name));
  }
}
for (const name of assetFiles) copyFileSync(join(root, 'web', 'assets', name), join(targetAssets, name));
buildSync({ stdin: { contents: "export { DiscordSDK } from '@discord/embedded-app-sdk';", resolveDir: root },
  outfile: join(target, 'discord-sdk.js'), bundle: true, format: 'esm', minify: true, legalComments: 'linked', absWorkingDir: root });
copyFileSync(join(root, 'node_modules', '@discord', 'embedded-app-sdk', 'LICENSE.md'), join(target, 'discord-sdk.LICENSE.md'));

// Signed SHA-256 manifest for Capacitor Android silent delta OTA updates (scripts/ota-manifest.cjs).
// The native floor follows the Capacitor plugins the web code uses (mobile/native-compat.json).
const nativeCompat = JSON.parse(readFileSync(join(root, 'mobile', 'native-compat.json'), 'utf8'));
const usedPlugins = ota.nativePluginsUsed(webFiles.filter(name => name.endsWith('.js')).map(name => readFileSync(join(root, 'web', name), 'utf8')));
const { bytes: manifestBytes } = ota.buildManifest(target, { minNativeVersion: ota.minNativeVersion(usedPlugins, nativeCompat), issuedAt: Date.now() });
writeFileSync(join(target, ota.MANIFEST_NAME), manifestBytes);
const signaturePath = join(target, ota.SIGNATURE_NAME);
const keyPath = ota.signingKeyPath();
if (keyPath) {
  const signature = ota.signManifest(manifestBytes, readFileSync(keyPath, 'utf8'));
  const publicKeyPath = process.env.UBUBALL_OTA_PUBLIC_KEY || join(root, 'mobile', 'ota-public-key.pem');
  if (!ota.verifyManifest(manifestBytes, signature, readFileSync(publicKeyPath, 'utf8'))) {
    throw new Error(`OTA signing key ${keyPath} does not match ${publicKeyPath}; installed apps would reject this manifest.`);
  }
  writeFileSync(signaturePath, signature + '\n');
} else {
  rmSync(signaturePath, { force: true });
  if (requireOtaSignature) throw new Error('No OTA signing key found (UBUBALL_OTA_SIGNING_KEY or %LOCALAPPDATA%\\ubumint\\ota-signing-key.pem); refusing to publish an unsigned mobile manifest.');
}
