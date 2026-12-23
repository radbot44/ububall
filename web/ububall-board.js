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
    let fixed = null;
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
      gameUi.dropdown(trigger, menu, { prepare: () => menu.replaceChildren(...items()) });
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
    function lineupChoices(side) {
      return [heading(teamNames[side]), ...lineup(side).map(({ i, kind }, n) => {
        const entry = kind === 'cpu' ? hooks.cpuEntry(i) : hooks.entry(side, humans(side).findIndex(s => s.i === i));
        return node('button', { type: 'button', onclick: () => showChoices(...slotChoices(i)) },
          sprite(entry), node('span', { textContent: entry?.model?.parts.fullName || 'Player ' + (n + 1) }), role(side, kind));
      })];
    }
    function sideControl(side) {
      const current = control(side);
      const b = button(current, null, 'board-controller');
      b.append(gameUi.icon('chevron-down'));
      b.ariaLabel = teamNames[side] + ' controls · ' + current;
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
      dropdown(token, () => slotChoices(i));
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
    $('size-less').onclick = () => resize(counts().map(n => n - 1));
    $('size-more').onclick = () => resize(counts().map(n => n + 1));
    function sizeMenu() {
      const sizes = counts();
      const presets = node('div', { className: 'board-presets' });
      for (let n = 1; n <= SLOTS; n++) {
        const b = item(n + 'v' + n, () => resize([n, n]));
        b.setAttribute('aria-pressed', String(sizes.every(v => v === n)));
        presets.append(b);
      }
      return [heading('Match size'), presets, ...teamNames.map((name, side) =>
        stepper(name, Array.from({ length: SLOTS }, (_, i) => ({ value: i + 1, label: i + 1 })), sizes[side], value => {
          sizes[side] = value;
          resize(sizes);
          menu.replaceChildren(...sizeMenu());
        }, 'Fewer on ' + name, 'More on ' + name))];
    }
    dropdown($('size-pick'), sizeMenu);
    const sprite = entry => entry?.model ? hooks.sprite(entry.model) : node('span', { className: 'board-art-empty' });
    // A room's row for someone else: a teammate's ubu shows, and an opponent's is a silhouette until kickoff.
    function roomRow({ kind, i }) {
      const { seat, n } = owners[i];
      const entry = kind === 'mate' ? hooks.mateEntry(room.rosters[seat]?.[n]) : null;
      const title = entry?.model?.parts.fullName ?? '', power = entry?.model ? hooks.superOf(entry, n) : null;
      const row = node('div', { className: 'board-row' }, sprite(entry),
        node('div', { className: 'board-cycle' }, node('strong', { textContent: title }),
          ...(power ? [node('small', {}, node('img', { src: power.icon, alt: '' }), node('span', { textContent: power.displayName }))] : [])));
      row.dataset.kind = kind;
      row.toggleAttribute('data-absent', !room.connected[seat]);
      return row;
    }
    function slotRow({ kind, i }, n) {
      if (kind === 'mate' || kind === 'foe') return roomRow({ kind, i });
      const side = sideOf(i), who = role(side, kind), place = humans(side).findIndex(s => s.i === i);
      const entry = kind === 'you' ? hooks.entry(side, place) : hooks.cpuEntry(i);
      const title = entry?.model?.parts.fullName || 'Choose ubu';
      const power = entry?.model ? hooks.superOf(entry, n) : null;
      const compact = !room && lineup(side).length > 4;
      const row = node('button', { type: 'button', className: 'board-row', ariaLabel: title + ' · ' + who }, sprite(entry));
      row.dataset.kind = kind === 'you' && friend === side ? 'friend' : kind;
      if (!compact) {
        const label = node('span', { className: 'board-cycle' }, node('strong', { textContent: title }));
        if (power) label.append(node('small', {}, node('img', { src: power.icon, alt: '' }), node('span', { textContent: power.displayName })));
        row.append(label);
      }
      if (!room && control(side) === 'Mixed') row.append(node('span', { className: 'board-who', textContent: who }));
      if (!compact) row.append(gameUi.icon('chevron-down'));
      wireToken(row, i);
      return row;
    }
    // A side's CPU: Brain is how well it plays, Brawn how good its generated ubus are (a change rerolls them).
    function stepper(name, list, value, set, less, more) {
      const at = Math.max(0, list.findIndex(l => l.value === value));
      const button = (icon, label, by) => Object.assign(node('button', { type: 'button', disabled: !list[at + by], onclick: () => set(list[at + by].value) }, gameUi.icon(icon)), { ariaLabel: label });
      return node('div', { className: 'board-level' }, node('small', { className: 'board-level-name', textContent: name }),
        button('chevron-left', less, -1), node('span', { textContent: list[at].label }), button('chevron-right', more, 1));
    }
    function cpuPicker(side) {
      const brain = hooks.levels().find(l => l.value === levelOf(side)).label;
      const brawn = hooks.brawns().find(l => l.value === brawns[side]).label;
      const b = node('button', { type: 'button', className: 'board-brain', ariaLabel: 'CPU settings · Brain ' + brain + ' · Brawn ' + brawn },
        ...[['Brain', brain], ['Brawn', brawn]].map(([name, value]) => node('span', {}, node('small', { textContent: name }), node('strong', { textContent: value }))), gameUi.icon('chevron-down'));
      function update() {
        changed();
        menu.anchor = $('board-cols').children[side].querySelector('.board-brain');
        menu.anchor.setAttribute('aria-expanded', 'true');
        menu.replaceChildren(...options());
      }
      const options = () => [heading(teamNames[side] + ' CPU'),
        stepper('Brain', hooks.levels(), levelOf(side), value => { levels[side] = value; update(); }, 'Easier CPU', 'Harder CPU'),
        stepper('Brawn', hooks.brawns(), brawns[side], value => { brawns[side] = value; hooks.brawnChanged(side); update(); }, 'Weaker CPU ubus', 'Stronger CPU ubus')];
      return dropdown(b, options);
    }
    function roomMembers(side) {
      const seats = room.sides.flatMap((s, seat) => s === side ? [seat] : []);
      const count = lineup(side).length;
      const summary = seats.length + (seats.length === 1 ? ' player' : ' players') + ' · ' + count + (count === 1 ? ' ubu' : ' ubus');
      const b = button(node('span', { textContent: summary }), null, 'board-members');
      b.append(gameUi.icon('chevron-down'));
      return dropdown(b, () => [heading(teamNames[side]), ...seats.map(seat => {
        const name = ububallLobby.label(room, seat);
        const label = node('div', { className: 'board-member' }, ububallLobby.player(room, seat, room.counts[seat]));
        if (seat !== room.seat && room.hostSeat === room.seat) {
          const remove = item(gameUi.icon('x'), () => hooks.roomRemove(seat, name));
          remove.ariaLabel = 'Remove ' + name;
          label.append(remove);
        }
        return label;
      })]);
    }
    function benchRows(players) {
      const rows = [];
      for (const player of players) {
        const { seat, n } = owners[player.i];
        if (!n) rows.push(ububallLobby.player(room, seat, seat === room.seat ? mine : room.counts[seat]));
        if (player.kind !== 'foe') rows.push(slotRow(player));
        else if (!n) {
          const hidden = node('div', { className: 'bench-hidden', ariaLabel: 'Lineup hidden until kickoff' });
          for (let i = 0; i < room.counts[seat]; i++) hidden.append(node('span', { textContent: '?' }));
          rows.push(hidden);
        }
      }
      return rows;
    }
    function render() {
      const sizes = counts();
      $('size-less').disabled = sizes.includes(1);
      $('size-more').disabled = sizes.includes(SLOTS);
      $('size-count').textContent = sizes.join('v');
      $('size-pick').ariaLabel = 'Match size · ' + sizes.join('v');
      $('board-heading').textContent = room ? 'Team room' : 'Tournament';
      $('board-cols').replaceChildren(...teamNames.map((name, side) => {
        const title = node('strong', { textContent: name });
        const head = node('div', { className: 'board-head' }, title, room ? node('small', { textContent: side === room.sides[room.seat] ? 'Your side' : '' }) : sideControl(side));
        const col = node('div', { className: 'board-col' }, head);
        col.dataset.side = String(side);
        const players = lineup(side);
        const human = humans(side).length;
        const picker = human ? hooks.teamPicker(side) : null;
        if (picker) col.append(picker);
        if (players.some(s => s.kind === 'cpu')) col.append(cpuPicker(side));
        const rows = node('div', { className: 'board-rows' }, ...(room ? benchRows(players) : players.map(slotRow)));
        rows.classList.toggle('many', players.length > 4);
        if (!room && !human) {
          const edit = node('button', { type: 'button', className: 'board-edit cpu-edit' }, gameUi.icon('edit'), 'Edit players');
          col.append(dropdown(edit, () => lineupChoices(side)));
        }
        col.append(rows);
        if (room) {
          if (players.length) head.after(roomMembers(side));
          else col.append(button('Invite friend', () => $('room-invite').click(), 'board-add board-invite'));
          const on = side === room.sides[room.seat];
          if (!on && room.sides.filter(s => s === side).length < SLOTS) col.append(node('button', { type: 'button', className: 'board-add', onclick: () => hooks.roomSide(side) }, gameUi.icon('arrows-shuffle'), 'Switch sides'));
          if (on && roomSpace() > 0 && hooks.canAdd(side)) col.append(node('button', { type: 'button', className: 'board-add', onclick: () => changeMine(mine + 1, mine) }, gameUi.icon('plus'), 'Add ubu'));
        }
        return col;
      }));
      renderRules();
    }
    function matchup(side) {
      const who = control(side);
      return who === 'Mixed' ? role(side, 'you') + ' + ' + (lineup(side).length - humans(side).length) + ' CPU' : who;
    }
    function renderRules() {
      const current = rinkSize(), custom = hooks.custom();
      $('rules-setup').hidden = custom;
      $('custom-setup').hidden = !custom;
      $('custom-open').setAttribute('aria-pressed', String(custom));
      $('rink-value').textContent = (choice.size === current ? '' : 'Auto · ') + Rules.RINK_SIZES[current].name;
      $('goal-value').textContent = (choice.target == null ? 'Auto · ' : '') + goals();
      if (room) {
        const rules = $('room-rules'), expanded = rules.getAttribute('aria-expanded') === 'true';
        $('room-home').textContent = 'Saffron · ' + counts()[0];
        $('room-away').textContent = 'Amethyst · ' + counts()[1];
        const mode = room.mode.split('-').map(part => part[0].toUpperCase() + part.slice(1)).join(' + ');
        rules.textContent = expanded ? 'Done' : [mode, Rules.RINK_SIZES[current].name + ' rink', 'First to ' + goals()].join(' · ');
        rules.disabled = !room.canChangeRules;
        if (!rules.disabled && !expanded) rules.append(node('span', { className: 'room-edit', textContent: 'Rules' }), gameUi.icon('edit'));
      }
      $('board-summary').textContent = room ? room.hostSeat === room.seat ? room.sides.length + (room.sides.length === 1 ? ' player' : ' players') + ' · You host' : 'Host · ' + ububallLobby.label(room, room.hostSeat)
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
      counts, humans, lineup, assign, wireToken, rules, render, renderRules, rinkSize, goals,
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
      fixCount: n => { fixed = n || null; },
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
      // Sized rules being reopened bring their rink and goal choices with them. A rink Auto already picks stays on Auto.
      pin(from) { if (from.size !== rinkSize()) choice.size = from.size; choice.target = from.goals === Rules.RINK_SIZES[from.size].goals ? null : from.goals; },
      remember() { if (room) return; try { localStorage.setItem(KEY, JSON.stringify({ slots, levels, brawns, friend, size: choice.size, target: choice.target })); } catch {} }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create }; else root.ububallBoard = { create };
})(globalThis);
