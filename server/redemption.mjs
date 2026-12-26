const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

export async function redemptionPage(request, env, url) {
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" };
  if (!['GET','HEAD'].includes(request.method)) return new Response(null, { status: 405, headers });
  let code;
  try { code = decodeURIComponent(url.pathname.slice(8)) || url.searchParams.get('code'); }
  catch { return new Response('Invalid link.', { status: 400, headers }); }
  let pack;
  if (code && code.length <= 128 && env.MINT_ID) {
    const queue = env.QUEUE.get(env.QUEUE.idFromName('ububall'));
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (await queue.allow('redeem-view:' + ip, 180, 60000)) {
      pack = await env.MINT.get(env.MINT.idFromName(env.MINT_ID)).publicPack(code);
    }
  }
  const social = pack?.social === 'pack', mystery = pack?.social === 'mystery';
  const poster = pack?.poster && '/api/art/' + pack.poster;
  const count = pack ? pack.count + (pack.count === 1 ? ' collectible' : ' collectibles') : '';
  const title = social ? escape(pack.name) : mystery ? 'Mystery pack' : 'Redeem a pack';
  const description = social ? 'Open this Special Edition pack with ' + count + '.' :
    mystery ? 'A surprise is waiting on ububall.' : 'Sign in to check your ububall pack.';
  const image = social && poster || '/assets/ububall-social.png';
  return new Response(request.method === 'HEAD' ? null : `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Ububall</title><meta property="og:title" content="${title} · Ububall">
<meta property="og:type" content="website"><meta property="og:description" content="${description}">
<meta property="og:image" content="${escape(url.origin + image)}"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/site.css"><script defer src="/redeem.js"></script>
<style>
body{display:grid;place-items:center;min-height:100dvh;overflow:auto;color:#fff}
main{width:min(92vw,28rem);margin:1rem 0;padding:2rem 1.5rem 2.25rem;border-radius:1.5rem;background:var(--slab);box-shadow:var(--panel-shadow);text-align:center;overflow-wrap:anywhere}
nav,#claim{display:flex;align-items:center;gap:.75rem;justify-content:center;flex-wrap:wrap}
nav{justify-content:space-between;font:800 1rem var(--font-display)}nav a{padding:.375rem 0}
.brand{display:block;width:min(10rem,43vw)}h1{font:800 clamp(1.75rem,6vw,2.7rem)/1.05 var(--font-display),sans-serif;margin:1rem 0;text-wrap:balance}
.cover{display:block;margin:auto;max-width:100%;max-height:42dvh;filter:drop-shadow(.3rem .45rem 0 #0b0c10)}
p{color:#c5c4d4;margin:.85rem auto 1.35rem}form input{display:block;width:100%;margin-bottom:1rem}
@media (orientation:portrait) and (height <= 45rem){
  main{width:min(94vw,28rem);margin:.5rem 0;padding:1rem 1rem 1.25rem}
  .brand{width:7.5rem}h1{margin:.75rem 0;font-size:1.5rem}
  .cover{max-height:36dvh}p{margin:.6rem 0 1rem}#claim{gap:.5rem}
}
@media (orientation:landscape) and (height <= 30rem){
  main{width:min(94vw,40rem);margin:.5rem 0;padding:.5rem 1.25rem 1rem}
  .brand{width:7rem}h1{font-size:1.375rem;margin:.4rem 0}
  p{margin:.5rem auto .75rem}
  main:has(#preview:not([hidden]) .cover){display:grid;grid-template-columns:min(30%,10rem) 1fr;column-gap:1rem;align-items:center}
  nav{grid-column:1/-1}#preview{grid-area:2/1/span 3}
}
</style></head><body><main>
<nav><a href="/"><img class="brand" src="/assets/ububall-logo.svg" alt="Ububall home"></a><a href="/mint">Ubu Mint</a></nav>
<h1>${pack?.preview ? escape(pack.name) : 'Redeem a pack'}</h1>
${pack?.preview ? '<div id="preview">' + (poster ? '<img class="cover" src="' + poster + '" alt="Sealed pack">' : '') + '<strong>' + count + '</strong></div>' : ''}
<p role="status" id="info">Checking sign-in…</p>
<form hidden><input class="game-dialog-input" aria-label="Pack code" placeholder="Pack code" maxlength="128" required autocapitalize="off" autocomplete="off">
<button class="primary">Continue</button></form>
<div id="claim" hidden><button type="button" class="quiet" id="edit-code">Edit code</button>
<a id="login" class="button primary" href="/auth/discord?return=%2Fredeem">Sign in with Discord</a></div>
</main></body></html>`, { headers });
}
