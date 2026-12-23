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
    mystery ? 'A surprise is waiting on UbuBall.' : 'Sign in to check your UbuBall pack.';
  const image = social && poster || '/assets/ububall-social.png';
  return new Response(request.method === 'HEAD' ? null : `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · UbuBall</title><meta property="og:title" content="${title} · UbuBall">
<meta property="og:type" content="website"><meta property="og:description" content="${description}">
<meta property="og:image" content="${escape(url.origin + image)}"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/site.css"><script defer src="/redeem.js"></script>
<style>
body{display:grid;place-items:center;min-height:100dvh;overflow:auto;color:#fff}
main{width:min(92vw,28rem);margin:1rem 0;padding:2rem 1.5rem 2.25rem;border-radius:1.5rem;background:var(--slab);box-shadow:var(--panel-shadow);text-align:center;overflow-wrap:anywhere}
.brand{width:11rem}h1{font:800 clamp(1.75rem,6vw,2.7rem)/1.05 var(--font-display),sans-serif;margin:1rem 0}
.cover{max-width:100%;max-height:42dvh;filter:drop-shadow(.3rem .45rem 0 #0b0c10)}
p{color:#c5c4d4;margin:.85rem auto 1.35rem}form input{display:block;width:100%;margin-bottom:1rem}
</style></head><body><main>
<img class="brand" src="/assets/ububall-logo.svg" alt="UbuBall">
<h1>${pack?.preview ? escape(pack.name) : 'Redeem a pack'}</h1>
${pack?.preview && poster ? '<img class="cover" src="' + poster + '" alt="Sealed pack">' : ''}
${pack?.preview ? '<strong>' + count + '</strong>' : ''}
<p role="status" id="info">Checking sign-in…</p>
<form hidden><input class="game-dialog-input" aria-label="Pack code" placeholder="Pack code" maxlength="128" required autocapitalize="off" autocomplete="off">
<button class="primary">Check code</button></form>
<a hidden id="login" class="button primary" href="/auth/discord?return=%2Fredeem">Sign in with Discord</a>
</main></body></html>`, { headers });
}
