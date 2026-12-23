'use strict';
// The preview and export use the same pixels. Only artwork, team labels and
// public match facts reach the painter. Never read seat names or account data.
const ububallShare = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $('print-dialog'), canvas = $('print-preview'), status = $('print-status');
  const tabs = [...dialog.querySelectorAll('nav button')];
  const save = $('print-save'), copy = $('print-copy'), send = $('print-send');
  const formats = [[1440, 1440], [1920, 1200], [1200, 1500]];
  const cream = '#fffaf0';
  let active, png, revision = 0;
  async function image(url) {
    const img = new Image();
    img.src = await url;
    await img.decode();
    return img;
  }
  function artwork(models, size = 512) {
    return Promise.all(models.map(model => image(ubuRender.sprite(model, size))));
  }
  function tournament(t, wins, modelOf) {
    const team = t.teams[t.champion], final = wins.at(-1);
    const rounds = ['R64', 'R32', 'R16', 'QF', 'SF', 'FINAL'].slice(-wins.length);
    const score = g => g.goals + '–' + g.against;
    open({
      cup: t, modelOf, name: team.name, title: 'CHAMPIONS', label: 'Tournament champions',
      players: team.team.map(modelOf), score: score(final), opponent: t.teams[final.opponent].name,
      meta: t.size + ' TEAMS   /   ' + team.team.length + 'v' + team.team.length,
      badge: ['SEED', team.seed], record: wins.length + ' WINS  /  ' + wins.reduce((sum, g) => sum + g.goals, 0) + ' GOALS',
      lines: wins.map((g, i) => [rounds[i], t.teams[g.opponent].name, score(g)])
    });
  }
  function match({ entries, counts, winner, t, forfeit }, scores, turns) {
    const sides = [entries.slice(0, counts[0]), entries.slice(counts[0], counts[0] + counts[1])];
    const names = ['Saffron', 'Amethyst'], draw = winner == null, first = winner ?? 0, other = 1 - first;
    const score = scores[first] + '–' + scores[other];
    const sum = (key, side) => (t[key] || []).slice(side ? counts[0] : 0, side ? counts[0] + counts[1] : counts[0]).reduce((a, b) => a + b, 0);
    const lines = ['shots', 'saves', 'checks'].map(k => [String(sum(k, first)), k[0].toUpperCase() + k.slice(1), String(sum(k, other))]);
    open({
      name: draw ? 'Saffron vs Amethyst' : names[first], title: draw ? 'DRAW' : forfeit ? 'FORFEIT' : 'VICTORY',
      label: draw ? 'Match drawn' : forfeit ? 'Won by forfeit' : 'Match winner', draw,
      players: sides[first].map(e => e.model), rivals: sides[other].map(e => e.model),
      score, forfeit, opponent: names[other], first: names[first], meta: counts.join('v') + '   /   ' + turns + (turns === 1 ? ' TURN' : ' TURNS'),
      badge: ['FINAL', score], record: forfeit ? 'FORFEIT' : 'FINAL   /   ' + score, lines
    });
  }
  // Coordinates are in a 1000-unit design grid for every aspect ratio. The look is Home's (ububall-mould.js).
  const M = ububallMould, slate = M.SLATE, night = '#222630', dim = '#b9bfce';
  function paint(d, format, logo, team, rivals, seeds) {
    [canvas.width, canvas.height] = formats[format];
    const c = canvas.getContext('2d'), k = canvas.width / 1000, theme = getComputedStyle(document.documentElement);
    c.scale(k, k);
    const [gold, purple] = ['home', 'away'].map(side => theme.getPropertyValue('--team-' + side).trim());
    const colorOf = name => name === 'Amethyst' ? purple : gold, inkOf = color => color === purple ? '#fff' : '#1b1606';
    const own = d.draw ? slate : colorOf(d.cup ? null : d.name), ink = own === slate ? '#fff' : inkOf(own);
    function text(s, x, y, size, width, color = cream, align = 'center', weight = 800) {
      c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
      c.font = weight + ' ' + size + 'px "Uburoom Sans", sans-serif';
      const ratio = Math.min(1, width / Math.max(1, c.measureText(s).width));
      if (ratio < 1) c.font = weight + ' ' + Math.max(size * .55, size * ratio) + 'px "Uburoom Sans", sans-serif';
      c.fillText(s, x, y, width);
    }
    const slab = (points, color, options) => M.slab(c, points, { color, u: 1.15, r: 20, depth: 15, ...options });
    // Ubus are thick black-edged tokens, pushed the same way as the lettering.
    function face(img, x, y, r) {
      const edge = Math.max(2, r * .06), deep = r * .12;
      c.fillStyle = M.INK;
      for (let i = 0; i <= 12; i++) { c.beginPath(); c.arc(x + deep * .6 * i / 12, y + deep * i / 12, r + edge, 0, 7); c.fill(); }
      c.drawImage(img, x - r, y - r, 2 * r, 2 * r);
    }
    function lineup(images, x, y, width, height) {
      const n = images.length, rows = n > 4 ? 2 : 1, cols = Math.ceil(n / rows);
      const size = Math.min(width / (1 + (cols - 1) * .83), height / (rows === 2 ? 1.82 : 1));
      for (let row = 0; row < rows; row++) {
        const group = images.slice(row * cols, (row + 1) * cols);
        const dist = i => i - (group.length - 1) / 2;
        const order = group.map((_, i) => i).sort((a, b) => Math.abs(dist(b)) - Math.abs(dist(a)));
        for (const i of order) {
          const r = size * (.47 - .062 * Math.abs(dist(i)));
          face(group[i], x + dist(i) * size * .83, y + (row - (rows - 1) / 2) * size * .81, r);
        }
      }
    }
    function roster(x, y, width, height) {
      if (!d.draw) return lineup(team, x, y, width, height);
      lineup(team, x - width * .265, y, width * .45, height);
      lineup(rivals, x + width * .265, y, width * .45, height);
    }
    function header(y, scale = 1, inset = 46) {
      c.drawImage(logo, inset, y - 26 * scale, 165 * scale, 54 * scale);
      text(d.meta, 1000 - inset, y, 25 * scale, 550, cream, 'right');
    }
    // The road to the cup on its own rink, sunk into the panel.
    function bracket(left, top, wide, tall) {
      const t = d.cup, depth = t.rounds.length, count = t.size / 2, cx = left + wide / 2, cy = top + tall / 2, reach = tall / 2 - 32;
      const x = (i, level) => left + 24 + (i + .5) * (wide - 48) * (2 ** level) / count;
      c.fillStyle = '#12151c'; c.beginPath(); c.roundRect(left, top, wide, tall, 70); c.fill();
      c.strokeStyle = '#4b5468'; c.lineWidth = 3; c.stroke();
      const lines = [];
      for (const half of [0, 1]) {
        const y = level => cy + (half ? 1 : -1) * (reach - level * reach / depth);
        for (let r = 0; r < depth; r++) {
          const slots = count >> r;
          for (let i = 0; i < slots; i++) {
            const slot = half * slots + i, id = t.rounds[r][slot >> 1].teams[slot % 2];
            const a = x(i, r), b = slots === 1 ? a : x(i >> 1, r + 1), mid = (y(r) + y(r + 1)) / 2;
            lines.push({ won: id === t.champion, first: !r, id, a, y0: y(r), path: [[a, y(r)], [a, mid], [b, mid], [b, y(r + 1)]] });
          }
        }
      }
      // The champion's road goes on last, over the rest.
      for (const won of [false, true]) for (const l of lines) if (l.won === won) {
        c.strokeStyle = won ? gold : '#5c6579'; c.lineWidth = won ? 7 : 2.5; c.lineCap = c.lineJoin = 'round';
        c.beginPath(); l.path.forEach(p => c.lineTo(...p)); c.stroke();
      }
      const r = Math.min(24, (wide - 48) / count * .43);
      for (const l of lines) if (l.first) {
        if (!seeds) { c.fillStyle = l.won ? gold : '#5c6579'; c.beginPath(); c.arc(l.a, l.y0, 5, 0, 7); c.fill(); continue; }
        if (l.won) { c.fillStyle = gold; c.beginPath(); c.arc(l.a, l.y0, r + 5, 0, 7); c.fill(); }
        face(seeds[l.id], l.a, l.y0, r);
      }
      slab(M.box(cx - 66, cy - 31, 132, 54, 5), gold, { r: 13, depth: 9, u: .8 });
      M.lettering(c, d.score, cx, cy - 4, 42, { width: 112 });
    }
    function stats(y, height, x, width, size, color, rule) {
      const step = height / d.lines.length;
      d.lines.forEach(([left, middle, right], i) => {
        const row = y + step * (i + .5);
        if (i) { c.fillStyle = rule; c.fillRect(x, y + step * i - 1.5, width, 3); }
        text(left, x, row, d.cup ? size * .68 : size, width * .17, color, 'left');
        text(middle, d.cup ? x + width * .2 : x + width / 2, row, size * .83, width * .58, color, d.cup ? 'left' : 'center');
        text(right, x + width, row, size, width * .19, color, 'right');
      });
    }
    M.backdrop(c, 1000, canvas.height / k, format === 1 ? 1.1 : 1.5);
    if (format === 0) {
      header(66, 1.2);
      // One big panel in the winner's colour, with its name on a plate across the foot.
      slab([[28, 140], [972, 116], [972, 814], [28, 854]], own, { u: 2.1, r: 34, depth: 26 });
      M.lettering(c, d.title, 494, 226, 176, { width: 900, tilt: -3.2, deep: 1.25 });
      if (d.draw) { lineup(team, 318, 408, 500, 216); lineup(rivals, 684, 554, 500, 216); } else roster(498, 476, 850, 342);
      slab([[66, 662], [946, 618], [934, 762], [54, 806]], night, { u: 1.5, r: 24, depth: 20 });
      M.lettering(c, d.name, 498, 711, 124, { width: 780, tilt: -2.86, fill: d.draw ? '#fff' : own === purple ? '#e4bcff' : '#ffe06b' });
      const line = d.cup ? d.lines.map(([round, , score]) => round + ' ' + score).join('   /   ') : d.draw ? 'ububall.com' : 'vs ' + d.opponent;
      M.lettering(c, d.score, 40, 936, 84, { align: 'left', width: 260 });
      text(d.cup ? 'vs ' + d.opponent : line, 960, d.draw ? 936 : 918, 40, 640, cream, 'right');
      if (!d.draw) text(d.cup ? line : d.label + '   /   ububall.com', 960, 962, 24, 640, dim, 'right');
    } else if (format === 1) {
      header(50, 1, 30);
      const left = d.cup ? gold : colorOf(d.first), right = d.cup ? slate : colorOf(d.opponent), seam = d.cup ? [[486, 458], 24] : [[512, 484], 24];
      const [[top, foot]] = seam;
      slab([[22, 96], [top, 90], [foot, 470], [22, 476]], left, { u: 1.5, r: 24, depth: 18 });
      slab([[top + 14, 90], [978, 84], [978, 464], [foot + 14, 470]], right, { u: 1.5, r: 24, depth: 18 });
      if (d.cup) {
        lineup(team, 246, 218, 400, 200);
        M.lettering(c, d.label.replace('Tournament ', '').replace(/^./, s => s.toUpperCase()), 246, 348, 40, { width: 380, tilt: -2 });
        M.lettering(c, d.name, 244, 412, 70, { width: 412, tilt: -2 });
        bracket(504, 112, 452, 330);
      } else {
        lineup(team, 256, 240, 430, 214); lineup(rivals, 742, 236, 430, 214);
        M.lettering(c, d.first, 250, 408, 82, { width: 420, tilt: -2.5 });
        M.lettering(c, d.opponent, 736, 404, 82, { width: 420, tilt: -2.5 });
        slab(M.box(448, 130, 100, 58, 6), night, { r: 15, depth: 11 });
        M.lettering(c, 'VS', 496, 158, 44, { width: 80 });
      }
      slab([[22, 502], [978, 496], [978, 594], [22, 594]], night, { u: 1.2, r: 22, depth: 14 });
      M.lettering(c, d.score, 46, 549, 76, { align: 'left', width: 220, fill: d.draw ? '#fff' : d.cup || d.first !== 'Amethyst' ? '#ffe06b' : '#e4bcff' });
      text(d.cup ? 'vs ' + d.opponent : d.draw ? 'Draw' : d.name + (d.forfeit ? ' wins by forfeit' : ' wins'), 262, 547, 34, d.cup ? 440 : 290, cream, 'left');
      if (!d.cup) d.lines.forEach(([a, label, b], i) => {
        text(a + ' – ' + b, 610 + i * 88, 536, 25, 84); text(label, 610 + i * 88, 565, 17, 84, dim);
      });
      text('ububall.com', 952, 547, 21, 132, dim, 'right');
    } else {
      // A ticket: the stub is punched off along a perforated line.
      const tear = 1024, paper = '#f3ead2';
      header(64, 1.25);
      slab([[28, 122], [972, 122], { x: 972, y: tear, bite: 44 }, { x: 28, y: tear, bite: 44 }], own, { u: 2.1, r: 30, depth: 24 });
      slab([{ x: 28, y: tear + 32, bite: 44 }, { x: 972, y: tear + 32, bite: 44 }, [972, 1212], [28, 1212]], paper, { u: 1.4, r: 30, depth: 18, dots: { dark: '#0000000d', bright: '#ffffff66' } });
      roster(500, 300, 700, 282);
      slab(M.box(782, 326, 164, 128, 8), night, { r: 22, depth: 15 });
      text(d.badge[0], 864, 356, 23, 130, dim);
      M.lettering(c, String(d.badge[1]).padStart(2, '0'), 862, 408, 62, { width: 136 });
      text(d.label.toUpperCase(), 500, 492, 29, 700, ink);
      M.lettering(c, d.name, 496, 574, 118, { width: 880, tilt: -2.4, deep: 1.15 });
      if (!d.cup) {
        text(d.first, 76, 696, 30, 355, ink, 'left');
        text(d.opponent, 924, 696, 30, 355, ink, 'right');
      }
      const y = d.cup ? 672 : 722, tall = tear - 30 - y;
      stats(y, tall, 76, 848, d.lines.length > 4 ? 42 : 52, ink, own === gold ? '#1b160638' : '#ffffff40');
      for (let i = 60; i < 464; i += 11) { c.fillStyle = '#151620'; c.fillRect(i + 14, 1096, 2 + (i * 3) % 7, 84); }
      text(d.record, 926, 1120, 31, 430, '#151620', 'right');
      text('ububall.com', 926, 1162, 29, 425, '#151620', 'right');
    }
  }
  async function preview(index) {
    const id = ++revision, d = active;
    tabs.forEach((b, n) => b.setAttribute('aria-pressed', String(n === index)));
    png = null;
    canvas.hidden = save.disabled = copy.disabled = send.disabled = true;
    status.textContent = 'Drawing…';
    try {
      const [logo, team, rivals, seeds] = await Promise.all([
        image('assets/ububall-logo.svg'), d.team, d.away,
        index === 1 && d.cup && d.cup.size <= 16 ? artwork(d.cup.teams.map(t => d.modelOf(t.team[0])), 128) : null,
        document.fonts.load('800 64px "Uburoom Sans"')
      ]);
      if (id !== revision) return;
      paint(d, index, logo, team, rivals, seeds);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (id !== revision) return;
      if (!blob) throw Error();
      png = new File([blob], 'ububall-' + (d.cup ? 'cup' : 'match') + '-' + ['team','wide','ticket'][index] + '.png', { type: 'image/png' });
      send.hidden = !ubuPlatform.isNative;
      if (send.hidden && navigator.share) {
        // A blocked share policy must never prevent previewing or downloading the image.
        try { send.hidden = navigator.canShare ? !navigator.canShare({ files: [png] }) : false; } catch {}
      }
      canvas.hidden = save.disabled = copy.disabled = send.disabled = false;
      canvas.setAttribute('aria-label', tabs[index].textContent + ' · ' + d.name + ' · ' + d.score);
      status.textContent = canvas.width + ' × ' + canvas.height + ' · PNG';
    } catch {
      if (id === revision) status.textContent = 'Image unavailable. Choose a format to try again.';
    }
  }
  function open(d) {
    active = d;
    d.team = artwork(d.players);
    d.away = d.rivals ? artwork(d.rivals) : null;
    $('print-title').textContent = d.cup ? 'Share victory' : 'Share result';
    tabs[1].textContent = d.cup ? 'Road to the cup' : 'Faceoff';
    tabs[2].textContent = d.cup ? 'Cup ticket' : 'Match ticket';
    copy.hidden = !(navigator.clipboard?.write && window.ClipboardItem);
    save.hidden = Boolean(ubuPlatform.isNative);
    send.hidden = !ubuPlatform.isNative && !navigator.share;
    dialog.showModal();
    void preview(0);
  }
  async function output(kind) {
    const file = png;
    if (!file) return;
    try {
      if (kind === 'copy') await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]);
      else await ubuPlatform.exportFile(file, file.name, { preferWebShare: kind === 'share' });
      if (png === file) status.textContent = kind === 'copy' ? 'Image copied' : kind === 'save' ? 'Image saved' : 'Shared';
    } catch (err) {
      if (png === file && err.name !== 'AbortError') status.textContent = 'Could not ' + kind + ' this image. Try another option.';
    }
  }
  tabs.forEach((b, n) => b.onclick = () => preview(n));
  save.onclick = () => output('save');
  copy.onclick = () => output('copy');
  send.onclick = () => output('share');
  $('print-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    revision++; active = png = null;
    canvas.width = canvas.height = 1;
  });
  return { match, tournament };
})();
