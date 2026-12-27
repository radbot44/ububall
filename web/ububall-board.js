'use strict';
// Match setup. Both teams share a size control. Players can override the size or controller
// on one side and mix human and CPU slots. Online rooms take their slots from the server.
(function(root) {
  const KEY = 'ububall-setup', SLOTS = 8, GOALS = [1, 3, 5, 7, 10], KINDS = ['you', 'cpu', 'off'];
  const freshSlots = () => Array.from({ length: SLOTS * 2 }, (_, i) => i < 3 ? 'you' : i >= SLOTS && i < SLOTS + 3 ? 'cpu' : 'off');
  const sideOf = i => i < SLOTS ? 0 : 1;
  const sideSlots = (list, side) => list.slice(side * SLOTS, (side + 1) * SLOTS);
  // Each side fields an ubu, and with a friend here each of you has a side (all-CPU exhibition matches are allowed).
  const legal = (list, friend) => [0, 1].every(side => sideSlots(list, side).some(kind => kind !== 'off')) &&
    (friend == null || [0, 1].every(side => sideSlots(list, side).includes('you')));
  function create({ $, node, gameUi, Rules, hooks }) {
    let slots = freshSlots(), levels = ['medium', 'medium'], brawns = ['random', 'random'], friend = null, seeded = false;
    const choice = { size: 'auto', target: null };
    // In a room: the server's view, how many ubus this player brings, and who each row belongs to. The local board waits in saved.
    let room = null, mine = 0, owners = [], saved = null;
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      const friendSaved = saved?.friend === 0 || saved?.friend === 1 ? saved.friend : null;
      if (Array.isArray(saved?.slots) && saved.slots.length === SLOTS * 2 && saved.slots.every(k => KINDS.includes(k)) && legal(saved.slots, friendSaved)) {
        slots = saved.slots;
        friend = friendSaved;
        seeded = true;
      }
      if (Array.isArray(saved?.levels) && saved.levels.length === 2 && saved.levels.every(l => typeof l === 'string')) levels = saved.levels;
      if (Array.isArray(saved?.brawns) && saved.brawns.length === 2 && saved.brawns.every(b => hooks.brawns().some(x => x.value === b))) brawns = saved.brawns;
      if (saved?.size === 'auto' || Rules.RINK_SIZES[saved?.size]) choice.size = saved.size;
      if (GOALS.includes(saved?.target)) choice.target = saved.target;
    } catch {}

    const inSide = side => slots.map((kind, i) => ({ kind, i })).slice(side * SLOTS, (side + 1) * SLOTS);
    const lineup = side => inSide(side).filter(s => s.kind !== 'off');
    const humans = side => inSide(side).filter(s => s.kind === 'you');
    const counts = () => [0, 1].map(side => lineup(side).length);
    // A room may still be waiting for someone on a side; its rink is sized as if they'd brought one ubu.
    // A tournament being set up fixes every side's size instead (fixCount).
    let fixed = 0;
    const sizedCounts = () => fixed ? [fixed, fixed] : counts().map(count => room ? Math.max(1, count) : count);
    const fits = (mode, id) => {
      const [left, right] = sizedCounts();
      try { Rules.sized(mode, { left, right, size: id }); return true; } catch { return false; }
    };
    // A pinned rink too small for the teams falls back to Auto's choice.
    const rinkSize = () => {
      const [left, right] = sizedCounts();
      return choice.size !== 'auto' && fits(hooks.mode(), choice.size) ? choice.size : Rules.rinkSizeFor(Math.max(left, right));
    };
    const goals = () => choice.target ?? Rules.RINK_SIZES[rinkSize()].goals;
    function rules(mode) {
      const [left, right] = sizedCounts();
      return Rules.sized(mode, { left, right, size: rinkSize(), goals: goals() });
    }
    const levelOf = side => {
      const list = hooks.levels();
      return list.some(l => l.value === levels[side]) ? levels[side] : list.at(-1).value;
    };
    function changed() { render(); hooks.changed(); }
    // Lays the room's seats out as rows, this player's from their own count, everyone else's from the server's.
    function layRoom() {
      const rows = [[], []];
      room.sides.forEach((side, seat) => {
        const count = seat === room.seat ? mine : Math.max(1, room.counts[seat]);
        for (let n = 0; n < count; n++) rows[side].push({ seat, n, kind: seat === room.seat ? 'you' : side === room.sides[room.seat] ? 'mate' : 'foe' });
      });
      owners = rows.flatMap(list => [...list.slice(0, SLOTS), ...Array(SLOTS - Math.min(SLOTS, list.length)).fill(null)]);
      slots = owners.map(row => row?.kind ?? 'off');
      choice.size = room.rink.size; choice.target = room.rink.goals;
    }
    const roomSpace = () => SLOTS - lineup(room.sides[room.seat]).length;
    function changeMine(to, place) {
      const side = room.sides[room.seat], grew = to > mine;
      mine = to;
      layRoom();
      hooks.humanChanged(side, place, grew);
      changed();
    }
    function setSlot(i, kind) {
      const side = sideOf(i), place = humans(side).filter(s => s.i < i).length, was = slots[i] === 'you', now = kind === 'you';
      slots[i] = kind;
      if (was !== now) hooks.humanChanged(side, place, now);
    }
    const canAssign = (i, kind) => !room && KINDS.includes(kind) && legal(slots.map((k, n) => n === i ? kind : k), friend);
    function assign(i, kind) {
      if (kind === slots[i] || !canAssign(i, kind)) return;
      setSlot(i, kind);
      changed();
    }
    const teamNames = ['Saffron', 'Amethyst'];
    const menu = $('board-control');
    const button = (label, onclick, className = '') => node('button', { type: 'button', className, onclick }, label);
    function dropdown(trigger, items) {
      gameUi.dropdown(trigger, menu, { prepare: event => menu.replaceChildren(...items(event)) });
      return trigger;
    }
    function item(label, act, selected = false, disabled = false) {
      const b = button(label, () => { menu.hidePopover(); act(); });
      b.disabled = disabled;
      if (selected) b.append(gameUi.icon('check'));
      return b;
    }
    const heading = text => node('strong', { className: 'board-menu-heading', textContent: text });
    const role = (side, kind) => kind === 'you' ? friend === side ? 'Friend' : 'You' : kind === 'cpu' ? 'CPU' : 'Off';
    const control = side => humans(side).length === 0 ? 'CPU' : humans(side).length === lineup(side).length ? role(side, 'you') : 'Mixed';
    // A friend always plays across the rink. Switching a side to CPU ends hot-seat.
    function setControl(side, who) {
      if (room) return;
      const previous = friend;
      friend = who === 'Friend' ? side : who === 'CPU' || friend === side ? null : friend;
      if (friend !== null && !humans(1 - friend).length) {
        for (const { i } of lineup(1 - friend)) setSlot(i, 'you');
      }
      for (const { i } of lineup(side)) setSlot(i, who === 'CPU' ? 'cpu' : 'you');
      if (friend !== previous) hooks.friendChanged();
      changed();
    }
    function showChoices(...items) {
      menu.replaceChildren(...items);
      gameUi.place(menu, menu.anchor);
    }
    function playerChoice(i) {
      const side = sideOf(i), kind = slots[i];
      const entry = kind === 'cpu' ? hooks.cpuEntry(i) : hooks.entry(side, humans(side).findIndex(s => s.i === i));
      return node('button', { type: 'button', onclick: () => showChoices(...slotChoices(i)) },
        sprite(entry), node('span', { textContent: entry?.model?.parts.fullName || 'Player ' + (i % SLOTS + 1) }), role(side, kind));
    }
    function lineupChoices(side) {
      return [heading(teamNames[side]), ...lineup(side).map(({ i }) => playerChoice(i))];
    }
    // Side panels (docs/rink-stage.md, decision 13) are cut around the rink, and their keys take the panel's shape there.
    // Each has a name, so a panel drawn again keeps the focus where it was.
    const block = (text, className = '') => node('strong', { className: 'block fit ' + className, textContent: text });
    // A label is words, or what `brief` makes of them: on a key too small for them all, only `kept` stays.
    const brief = (words, kept) => words.split(kept).flatMap((rest, n) => [...(n ? [kept] : []), ...(rest ? [node('span', { className: 'optional', textContent: rest })] : [])]);
    function panelKey(name, icon, label, onclick, className = '') {
      const b = node('button', { type: 'button', className: 'cut-key ' + className, onclick }, node('span', { className: 'block fit' }, ...(icon ? [gameUi.icon(icon)] : []), ...[label].flat()));
      b.dataset.key = name;
      return b;
    }
    const wing = side => $('wing-' + side);
    function fill(box, items) {
      const active = globalThis.document?.activeElement, key = active && box.contains(active) ? active.closest('[data-key]')?.dataset.key : null;
      box.replaceChildren(...items);
      // Only the one on show takes it.
      if (key) for (const el of box.querySelectorAll(`[data-key="${key}"]`)) el.focus({ preventScroll: true });
    }
    function sideControl(side) {
      const current = control(side);
      const b = node('button', { type: 'button', className: 'wing-who', ariaLabel: teamNames[side] + ' controls · ' + current }, block(current),
        node('span', { className: 'wing-team' }, node('small', { className: 'block sub fit', textContent: teamNames[side] }), node('span', { className: 'cut-key plain' }, gameUi.icon('chevron-down'))));
      b.dataset.key = 'who';
      return dropdown(b, () => [
        heading('Whole team'),
        ...['You', 'Friend', 'CPU'].map(who => item(who, () => setControl(side, who), current === who)),
        button('Mixed · Edit players', () => showChoices(...lineupChoices(side)))
      ]);
    }
    function slotChoices(i) {
      const side = sideOf(i), place = humans(side).findIndex(s => s.i === i);
      const entry = place >= 0 ? hooks.entry(side, place) : hooks.cpuEntry(i);
      const options = [heading(entry?.model?.parts.fullName || teamNames[side])];
      if (place >= 0) options.push(item(hooks.editLabel(), () => hooks.pick(side, place)));
      if (room) {
        options.push(item('Remove ubu', () => changeMine(mine - 1, place), false, mine < 2));
      } else {
        options.push(...KINDS.map(kind => item(role(side, kind), () => assign(i, kind), kind === slots[i], !canAssign(i, kind))));
      }
      return options;
    }
    function wireToken(token, i) {
      // Crowded lineups have no nameplates. When a fingertip covers several
      // faces, let the player pick by face and name instead of stacking order.
      const crowded = !room && !fixed && lineup(sideOf(i)).length > 4;
      if (crowded) token.classList.add('crowded');
      dropdown(token, event => {
        if (!crowded || !event.detail) return slotChoices(i);
        const nearby = [...new Set(document.elementsFromPoint(event.clientX, event.clientY)
          .filter(el => el.matches('.board-token.crowded')).map(el => Number(el.dataset.slot)))];
        return nearby.length > 1 ? [heading('Choose a player'), ...nearby.map(playerChoice)] : slotChoices(nearby[0] ?? i);
      });
    }
    // Resize in one pass. A human side takes its bench first. Keep the last human on each hot-seat side.
    function fitCounts(sizes) {
      for (const side of [0, 1]) {
        const list = inSide(side), adding = humans(side).length ? 'you' : 'cpu';
        let spare = lineup(side).length - sizes[side];
        for (const kind of ['cpu', 'you']) {
          for (const slot of list.slice().reverse()) {
            if (spare > 0 && slot.kind === kind && canAssign(slot.i, 'off')) {
              setSlot(slot.i, 'off');
              spare--;
            }
          }
        }
        for (const slot of list) {
          if (spare < 0 && slot.kind === 'off') {
            setSlot(slot.i, adding);
            spare++;
          }
        }
      }
    }
    function resize(sizes) {
      if (room || fixed || sizes.some(n => n < 1 || n > SLOTS)) return;
      fitCounts(sizes);
      changed();
    }
    // The size piece: both teams' size, a tournament's, or in a room how many ubus this player brings.
    function nudge(by) {
      if (room) changeMine(mine + by, by < 0 ? mine - 1 : mine);
      else if (fixed) hooks.sizeFixed(fixed + by);
      else resize(counts().map(n => n + by));
    }
    $('size-less').onclick = () => nudge(-1);
    $('size-more').onclick = () => nudge(1);
    function sizeMenu() {
      const sizes = counts();
      const presets = node('div', { className: 'board-presets' });
      for (let n = 1; n <= SLOTS; n++) {
        const b = item(n + 'v' + n, () => fixed ? hooks.sizeFixed(n) : resize([n, n]));
        b.setAttribute('aria-pressed', String(fixed ? fixed === n : sizes.every(v => v === n)));
        presets.append(b);
      }
      return [heading('Match size'), presets, ...(fixed ? [] : teamNames.map((name, side) =>
        stepper(name, Array.from({ length: SLOTS }, (_, i) => ({ value: i + 1, label: i + 1 })), sizes[side], value => {
          sizes[side] = value;
          resize(sizes);
          menu.replaceChildren(...sizeMenu());
        }, 'Fewer on ' + name, 'More on ' + name)))];
    }
    dropdown($('size-pick'), sizeMenu);
    function renderSize() {
      // A tournament's own rules set its size, and otherwise it has one of the sizes here.
      const custom = Boolean(fixed) && hooks.custom(), sizes = custom ? hooks.customSizes() : fixed ? [fixed, fixed] : counts();
      $('size-count').textContent = sizes.map(n => n || '?').join('v');
      $('size-count').ariaHidden = 'true';
      $('size-pick').hidden = Boolean(room) || custom;
      $('size-pick').ariaLabel = 'Match size · ' + sizes.join('v');
      $('size-less').disabled = custom || (room ? mine < 2 : sizes.includes(1));
      $('size-more').disabled = custom || (room ? !(roomSpace() > 0 && hooks.canAdd(room.sides[room.seat])) : sizes.includes(SLOTS));
      $('size-less').ariaLabel = room ? 'Bring one ubu fewer' : 'Fewer players on both sides';
      $('size-more').ariaLabel = room ? 'Bring another ubu' : 'More players on both sides';
    }
    const sprite = entry => entry?.model ? hooks.sprite(entry.model) : node('span', { className: 'board-art-empty' });
    // A side's CPU: Brain is how well it plays, Brawn how good its generated ubus are (a change rerolls them).
    function stepper(name, list, value, set, less, more) {
      const at = Math.max(0, list.findIndex(l => l.value === value));
      const button = (icon, label, by) => Object.assign(node('button', { type: 'button', disabled: !list[at + by], onclick: () => set(list[at + by].value) }, gameUi.icon(icon)), { ariaLabel: label });
      return node('div', { className: 'board-level' }, node('small', { className: 'board-level-name', textContent: name }),
        button('chevron-left', less, -1), node('span', { textContent: list[at].label }), button('chevron-right', more, 1));
    }
    // One of the two on a side panel: its name over a row of blocks. Random ubus light none.
    function gauge(name, list, value, set, less, more) {
      const at = Math.max(0, list.findIndex(l => l.value === value)), none = list[0].value === 'random' ? 1 : 0;
      const step = (icon, label, by) => {
        const b = node('button', { type: 'button', className: 'cut-key plain', disabled: !list[at + by], ariaLabel: label, onclick: () => set(list[at + by].value) }, gameUi.icon(icon));
        b.dataset.key = name + icon;
        return b;
      };
      return node('div', { className: 'wing-gauge roomy' }, block(list[at].label + ' ' + name), node('div', { className: 'wing-steps' }, step('minus', less, -1),
        node('span', { className: 'wing-blocks', ariaHidden: 'true' }, ...list.slice(none).map((_, i) => node('i', { className: i + none <= at ? 'on' : '' }))), step('plus', more, 1)));
    }
    // Both of them: `brain` and `brawn` are { list, value(), set(value) }. Where they don't fit, one key opens them.
    function cpuGauges(box, title, brain, brawn, shuffle) {
      const label = ({ list, value }) => (list.find(l => l.value === value()) ?? list[0]).label;
      // Let the two values stack on a narrow wing. Keep the full names in the menu.
      const split = !shuffle && brawn.value() !== 'random';
      const names = split ? [node('span', { className: 'line' }, ...brief(label(brain), brain.value() === 'god' ? 'God' : label(brain))),
        node('span', { className: 'spare', textContent: ' · ' }), node('span', { className: 'line', textContent: label(brawn) })] : label(brain);
      const small = panelKey('cpu', null, names, null, 'compact');
      small.ariaLabel = 'CPU settings · Brain ' + label(brain) + (shuffle ? ' · Equal stats' : ' · Brawn ' + label(brawn));
      if (!split) small.append(gameUi.icon('chevron-down'));
      const again = (dial, value) => {
        dial.set(value);
        menu.anchor = box.querySelector('[data-key="cpu"]') ?? menu.anchor;
        menu.anchor.setAttribute('aria-expanded', 'true');
        menu.replaceChildren(...options());
      };
      const options = () => [heading(shuffle ? hooks.custom() ? 'Equal stats' : 'Equal stats · No supers' : title),
        stepper('Brain', brain.list, brain.value(), value => again(brain, value), 'Easier CPU', 'Harder CPU'),
        shuffle ? item('Shuffle ubus', shuffle) : stepper('Brawn', brawn.list, brawn.value(), value => again(brawn, value), 'Weaker CPU ubus', 'Stronger CPU ubus')];
      return [gauge('brain', brain.list, brain.value(), brain.set, 'Easier CPU', 'Harder CPU'),
        shuffle ? panelKey('shuffle', 'shuffle', 'Shuffle', shuffle, 'roomy') : gauge('brawn', brawn.list, brawn.value(), brawn.set, 'Weaker CPU ubus', 'Stronger CPU ubus'), dropdown(small, options)];
    }
    const sideGauges = side => cpuGauges(wing(side), teamNames[side] + ' CPU',
      { list: hooks.levels(), value: () => levelOf(side), set: value => { levels[side] = value; changed(); } },
      { list: hooks.brawns(), value: () => brawns[side], set: value => { brawns[side] = value; hooks.brawnChanged(side); changed(); } },
      (hooks.custom() ? hooks.customStats() : Rules.builtIn(hooks.mode()).settings.stats.mode) === 'equal'
        ? () => { hooks.brawnChanged(side); changed(); } : null);
    // Things that stand at the foot of a panel.
    const lowest = (...items) => { for (const el of items) el.className += ' low'; return items; };
    // What a side panel says: who plays the side, then what they play with, from the bottom up.
    function sidePanel(side) {
      const people = humans(side).length, team = people ? hooks.teamKeys(side) : [], cpus = people < lineup(side).length;
      const players = cpus ? [dropdown(panelKey('players', null, brief('Edit players', 'players')), () => lineupChoices(side))] : [];
      // With both, a panel without much room keeps one key for each.
      if (cpus && people) for (const el of [...team.slice(0, -1), ...players]) el.className += ' roomy';
      return [sideControl(side), ...lowest(...team, ...(cpus ? sideGauges(side) : []), ...players)];
    }
    // In a room, the side's name over everyone on it and a place to join them.
    function seatRows(side) {
      const on = side === room.sides[room.seat], seats = room.sides.flatMap((s, seat) => s === side ? [seat] : []);
      const rows = seats.map(seat => {
        const name = ububallLobby.label(room, seat), row = node('div', { className: 'wing-seat' }, ububallLobby.player(room, seat, seat === room.seat ? mine : room.counts[seat]));
        if (seat !== room.seat && room.hostSeat === room.seat) {
          const remove = node('button', { type: 'button', className: 'seat-remove', ariaLabel: 'Remove ' + name, onclick: () => { menu.hidePopover(); hooks.roomRemove(seat, name); } }, gameUi.icon('x'));
          remove.dataset.key = 'remove-' + seat;
          row.append(remove);
        }
        return row;
      });
      const place = (label, act) => {
        const b = node('button', { type: 'button', className: 'wing-seat seat-open', onclick: () => { if (menu.matches(':popover-open')) menu.hidePopover(); act(); } }, node('i', {}), node('strong', { textContent: 'Open' }), node('small', { textContent: label }));
        b.dataset.key = 'open';
        rows.push(b);
      };
      if (on && roomSpace() > 0 && hooks.canAdd(side)) place('Add an ubu', () => changeMine(mine + 1, mine));
      if (!on && seats.length < SLOTS) place('Sit here', () => hooks.roomSide(side));
      return { on, seats, rows };
    }
    function roomPanel(side) {
      const { on, seats, rows } = seatRows(side);
      // The host starts the match. Only the other seats can signal Ready.
      const guests = seats.filter(i => i !== room.hostSeat);
      const ready = guests.filter(i => room.connected[i] && room.ready[i] && !room.reviewing?.[i]).length;
      const summary = !seats.length ? 'Nobody yet' : !guests.length ? 'Host' :
        guests.length === 1 && !room.connected[guests[0]] ? 'Offline' :
        guests.length === 1 && room.reviewing?.[guests[0]] ? 'Results' : ready + '/' + guests.length + ' ready';
      const small = panelKey('seats', null, summary, null, 'compact');
      small.ariaLabel = seats.length + (seats.length === 1 ? ' player' : ' players') + ' · ' + summary;
      small.append(gameUi.icon('chevron-down'));
      const low = on ? hooks.teamKeys(side) : [panelKey('invite', 'share', brief(hooks.inviteLabel(), 'Invite'), hooks.invite, 'wing-invite')];
      return [node('div', { className: 'wing-who' }, block(teamNames[side])), node('div', { className: 'wing-seats fades grow roomy' }, ...rows),
        dropdown(small, () => [heading(teamNames[side]), ...seatRows(side).rows]), ...lowest(...low)];
    }
    // A 1v1 online only chooses its rules here, between the two people in it.
    function renderDuel(duel) {
      const { names } = duel;
      for (const side of [0, 1]) fill(wing(side), [node('div', { className: 'wing-who' }, block(names[side]), node('span', { className: 'wing-team' }, node('small', { className: 'block sub', textContent: teamNames[side] })))]);
      $('size-count').textContent = '1v1';
      $('size-count').ariaHidden = 'false';
      $('size-pick').hidden = true;
      renderRules(duel);
    }
    function render() {
      renderSize();
      for (const side of [0, 1]) fill(wing(side), room ? roomPanel(side) : sidePanel(side));
      renderRules();
    }
    function matchup(side) {
      const who = control(side);
      return who === 'Mixed' ? role(side, 'you') + ' + ' + (lineup(side).length - humans(side).length) + ' CPU' : who;
    }
    function renderRules(duel) {
      if (duel) {
        const target = 'First to ' + duel.goal, clock = duel.seconds + 's to plan';
        $('duel-details').querySelector('strong').textContent = target;
        $('duel-details').querySelector('span').textContent = clock;
        $('board-summary').textContent = duel.names.join(' vs ') + ' · 1v1 · ' + target + ' · ' + clock;
        return;
      }
      const current = rinkSize(), custom = hooks.custom();
      $('goal-pick').hidden = $('rink-pick').hidden = custom;
      $('custom-edit').hidden = $('custom-clear').hidden = !custom;
      $('custom-open').setAttribute('aria-pressed', String(custom));
      $('rink-value').textContent = Rules.RINK_SIZES[current].name;
      $('goal-value').textContent = String(goals());
      const rinkLabel = $('rink-label');
      rinkLabel.textContent = choice.size === current ? 'rink' : 'Auto';
      rinkLabel.classList.toggle('auto', choice.size !== current);
      $('goal-auto').hidden = choice.target != null;
      $('rink-pick').ariaLabel = 'Rink · ' + Rules.RINK_SIZES[current].name + (choice.size === current ? '' : ' · Auto');
      $('goal-pick').ariaLabel = 'First to ' + goals() + (choice.target == null ? ' · Auto' : '');
      $('board-summary').textContent = room ? room.hostSeat === room.seat ? 'You host' : 'Host · ' + ububallLobby.label(room, room.hostSeat)
        : matchup(0) + ' vs ' + matchup(1) + (custom ? ' · Custom' : ' · First to ' + goals());
    }
    function updateChoice(key, value) {
      if (room && !room.canChangeRules) return;
      choice[key] = value;
      changed();
      if (room) hooks.roomRules({ size: choice.size, goals: choice.target });
    }
    dropdown($('rink-pick'), () => [heading('Rink size'),
      item('Auto', () => updateChoice('size', 'auto'), choice.size === 'auto'),
      ...Object.entries(Rules.RINK_SIZES).map(([id, r], n) =>
        item(r.name + ' · ' + (n * 2 + 1) + '–' + (n * 2 + 2) + ' a side', () => updateChoice('size', id), choice.size === id, !fits(hooks.mode(), id)))]);
    dropdown($('goal-pick'), () => [heading('First to'), ...[null, ...GOALS].map(n =>
      item(n == null ? 'Auto · ' + Rules.RINK_SIZES[rinkSize()].goals : String(n), () => updateChoice('target', n), choice.target === n))]);

    return {
      counts, humans, lineup, assign, wireToken, rules, render, renderDuel, renderRules, rinkSize, goals,
      // The setup board's own parts, for the tournament's side of it.
      parts: { fill, block, brief, panelKey, lowest, cpuGauges, dropdown, heading, item, menu },
      inRoom: () => Boolean(room),
      // Who a room's row belongs to, with their ubu when this player may see it.
      rowOwner: i => owners[i] ? { name: ububallLobby.label(room, owners[i].seat), entry: owners[i].kind === 'mate' ? hooks.mateEntry(room.rosters[owners[i].seat]?.[owners[i].n]) : null } : null,
      // Shows a room's seats, with this player bringing count ubus. The local board comes back on leaving.
      setRoom(view, count) {
        if (!room) { saved = { slots, friend, size: choice.size, target: choice.target }; friend = null; }
        // A new server snapshot may reassign seats or change the host.
        if (menu.matches(':popover-open')) menu.hidePopover();
        room = view; mine = count;
        layRoom();
      },
      setMine(count) { mine = count; layRoom(); },
      // How many ubus this player could bring, with what their teammates have.
      roomSpace: () => roomSpace() + mine,
      leaveRoom() {
        if (!room) return;
        room = null; owners = [];
        ({ slots, friend } = saved);
        choice.size = saved.size; choice.target = saved.target;
        saved = null;
      },
      levels: () => [levelOf(0), levelOf(1)],
      brawn: side => brawns[side],
      fixCount(n) { fixed = n || 0; renderSize(); },
      friendSide: () => friend,
      // The first side with a player on it (Saffron when all slots are CPU).
      homeSide: () => humans(0).length || !humans(1).length ? 0 : 1,
      // A first visit takes the CPU level last played; later ones keep their own.
      open(level) {
        if (!seeded && level) levels = [level, level];
        seeded = true;
        render();
      },
      // Rules with their own team sizes (custom rules brought back) set how many ubus each side fields.
      fitCounts,
      // A smaller preview can remove individual CPU slots from a mixed team.
      saveSlots() {
        const before = slots.slice();
        return () => { slots = before; };
      },
      // Sized rules being reopened bring their rink and goal choices with them. A rink Auto already picks stays on Auto.
      pin(from) { if (from.size !== rinkSize()) choice.size = from.size; choice.target = from.goals === Rules.RINK_SIZES[from.size].goals ? null : from.goals; },
      remember() { if (room) return; try { localStorage.setItem(KEY, JSON.stringify({ slots, levels, brawns, friend, size: choice.size, target: choice.target })); } catch {} }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create }; else root.ububallBoard = { create };
})(globalThis);
