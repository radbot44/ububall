'use strict';
// The preview and export use the same pixels. Only artwork, team labels and
// public match facts reach the painter. Never read seat names or account data.
const ububallShare = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $('print-dialog'), canvas = $('print-preview'), status = $('print-status');
  const tabs = [...dialog.querySelectorAll('nav button')];
  const save = $('print-save'), copy = $('print-copy'), send = $('print-send');
  const formats = [[1440, 1440], [1920, 1200], [1200, 1500]];
  const gold = '#ffdc57', black = '#151620', cream = '#fffaf0';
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
  // Coordinates are in a 1000-unit design grid for every aspect ratio.
  function paint(d, format, logo, team, rivals, seeds) {
    [canvas.width, canvas.height] = formats[format];
    const c = canvas.getContext('2d'), k = canvas.width / 1000;
    c.scale(k, k);
    const box = (x, y, w, h, color, radius = 0) => {
      c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, radius); c.fill();
    };
    function text(s, x, y, size, width, color = cream, align = 'center', weight = 800) {
      c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
      c.font = weight + ' ' + size + 'px "Uburoom Sans", sans-serif';
      const ratio = Math.min(1, width / Math.max(1, c.measureText(s).width));
      if (ratio < 1) c.font = weight + ' ' + Math.max(size * .55, size * ratio) + 'px "Uburoom Sans", sans-serif';
      c.fillText(s, x, y, width);
    }
    function face(img, x, y, r) {
      box(x - r, y - r, r * 2, r * 2, black, r);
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
          const r = size * (.5 - .066 * Math.abs(dist(i)));
          face(group[i], x + dist(i) * size * .83, y + (row - (rows - 1) / 2) * size * .81, r);
        }
      }
    }
    function roster(x, y, width, height) {
      if (!d.draw) return lineup(team, x, y, width, height);
      lineup(team, x - width * .265, y, width * .45, height);
      lineup(rivals, x + width * .265, y, width * .45, height);
    }
    function header(y, scale = 1) {
      c.drawImage(logo, 46, y - 26 * scale, 165 * scale, 54 * scale);
      text(d.meta, 950, y, 25 * scale, 550, cream, 'right');
    }
    function bracket() {
      const t = d.cup, depth = t.rounds.length, count = t.size / 2;
      const x = (i, level) => 548 + (i + .5) * 404 * (2 ** level) / count;
      box(524, 127, 452, 323, '#252936', 75);
      for (const half of [0, 1]) {
        const y = level => 288 + (half ? 1 : -1) * (132 - level * 132 / depth);
        for (let r = 0; r < depth; r++) {
          const slots = count >> r;
          for (let i = 0; i < slots; i++) {
            const slot = half * slots + i;
            const id = t.rounds[r][slot >> 1].teams[slot % 2];
            const a = x(i, r), b = slots === 1 ? a : x(i >> 1, r + 1), mid = (y(r) + y(r + 1)) / 2;
            c.strokeStyle = id === t.champion ? gold : '#666b79';
            c.lineWidth = id === t.champion ? 4 : 1.7;
            c.beginPath(); c.moveTo(a, y(r)); c.lineTo(a, mid); c.lineTo(b, mid); c.lineTo(b, y(r + 1)); c.stroke();
            if (!r && seeds) face(seeds[id], a, y(r), Math.min(21, 185 / count));
            else box(a - 3, y(r) - 3, 6, 6, c.strokeStyle, 3);
          }
        }
      }
      box(693, 264, 114, 48, gold, 24);
      text(d.score, 750, 288, 32, 92, black);
      text('ROAD TO THE CUP', 750, 479, 20, 390, gold);
    }
    function stats(y, height, x, width, size, ink, rule) {
      const step = height / d.lines.length;
      d.lines.forEach(([left, middle, right], i) => {
        const row = y + step * (i + .5);
        box(x, y + step * i, width, 2, rule);
        text(left, x, row, d.cup ? size * .68 : size, width * .17, ink, 'left');
        text(middle, d.cup ? x + width * .2 : x + width / 2, row, size * .83, width * .58, ink, d.cup ? 'left' : 'center');
        text(right, x + width, row, size, width * .19, ink, 'right');
      });
    }
    const total = d.draw ? d.score : d.score + '   vs   ' + d.opponent;
    if (format === 0) {
      const gradient = c.createRadialGradient(500, 440, 40, 500, 440, 580);
      gradient.addColorStop(0, '#97672d'); gradient.addColorStop(1, '#15151b');
      box(0, 0, 1000, 1000, gradient);
      for (let i = 0; i < 26; i++) {
        c.save(); c.translate(500, 490); c.rotate(i * Math.PI / 13);
        c.fillStyle = '#ffcb6414'; c.beginPath(); c.moveTo(0, 0); c.lineTo(800, -48); c.lineTo(800, 48); c.fill(); c.restore();
      }
      for (let i = 0; i < 46; i++) {
        c.save(); c.translate((i * 349) % 991, 107 + i * 97 % 655); c.rotate(i);
        box(-5, -11, 10, 22, i % 3 ? '#ffdd6080' : '#fff4ce66'); c.restore();
      }
      header(69, 1.2);
      c.save(); c.translate(500, 202); c.transform(1, 0, -.12, 1, 0, 0);
      text(d.title, 0, 10, 144, 918, '#885128'); text(d.title, 0, 0, 144, 918, gold); c.restore();
      roster(500, 480, 887, 360);
      c.save(); c.translate(500, 707); c.rotate(-.047); c.transform(1, 0, -.13, 1, 0, 0);
      box(-432, -58, 864, 140, '#946421', 9); box(-432, -68, 864, 140, gold, 9);
      text(d.name, 0, 0, 92, 790, black); c.restore();
      text(total, 500, 855, 57, 850);
      const footer = d.cup ? d.lines.map(([round, , score]) => round + ' ' + score).join('   /   ') : d.label.toUpperCase();
      text(footer, 500, 926, 25, 932, gold);
      text('ububall.com', 500, 970, 22, 270, '#ded6c4');
    } else if (format === 1) {
      const glow = c.createRadialGradient(245, 235, 0, 245, 235, 410);
      glow.addColorStop(0, '#4a3926'); glow.addColorStop(1, black);
      box(0, 0, 1000, 625, glow);
      for (let i = 0; i < 140; i++) { c.save(); c.translate(i * 11, 0); c.rotate(.48); box(0, 0, 1, 720, '#ffffff09'); c.restore(); }
      header(59);
      lineup(team, 256, 265, 428, 214);
      if (d.cup) {
        text(d.label.toUpperCase(), 256, 416, 23, 440, gold);
        text(d.name, 256, 466, 55, 452);
        bracket();
      } else {
        const teamInk = name => name === 'Amethyst' ? '#df99ff' : gold;
        text(d.first, 256, 416, 54, 440, teamInk(d.first));
        lineup(rivals, 744, 265, 428, 214);
        text(d.opponent, 744, 416, 54, 440, teamInk(d.opponent));
        text('VS', 500, 265, 28, 48, '#b5b5bf');
        text(d.lines.map(([a, label, b]) => a + '  ' + label + '  ' + b).join('       /       '), 500, 480, 25, 880);
      }
      box(0, 522, 1000, 103, '#101117'); box(0, 521, 1000, 3, gold);
      text('FINAL', 45, 574, 22, 90, gold, 'left');
      text(d.score, 149, 574, 60, 166, gold, 'left');
      text(d.cup ? 'vs ' + d.opponent : d.draw ? 'Draw' : d.name + (d.forfeit ? ' wins by forfeit' : ' wins'), 342, 574, 37, 425, cream, 'left');
      text('ububall.com', 955, 574, 24, 168, '#bfc1cb', 'right');
    } else {
      box(0, 0, 1000, 1250, gold); box(0, 0, 1000, 137, black); header(66, 1.25);
      roster(500, 319, 694, 279);
      box(796, 344, 148, 148, black, 74);
      text(d.badge[0], 870, 391, 23, 122, gold);
      text(String(d.badge[1]).padStart(2, '0'), 870, 446, 55, 115, gold);
      text(d.label.toUpperCase(), 500, 522, 31, 775, black);
      text(d.name, 500, 606, 103, 905, black);
      if (!d.cup) {
        text(d.first, 60, 708, 30, 355, black, 'left');
        text(d.opponent, 940, 708, 30, 355, black, 'right');
      }
      stats(d.cup ? 699 : 741, d.cup ? 316 : 274, 60, 880, d.lines.length > 4 ? 42 : 54, black, '#19182066');
      box(0, 1050, 1000, 200, '#fff1c7');
      for (let i = 0; i < 1000; i += 25) box(i, 1047, 13, 5, black);
      for (let i = 60; i < 464; i += 11) box(i, 1103, 2 + (i * 3) % 7, 94, black);
      text(d.record, 940, 1129, 31, 442, black, 'right');
      text('UBUBALL.COM', 940, 1173, 29, 425, black, 'right');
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
