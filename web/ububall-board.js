'use strict';
// New match's setup board. Every way to play a local match is the same screen: each slot on each side is You, CPU
// or off, and the rules stay in view beside them. A slot names its ubu and super, and its colour says who plays it.
// The owner button changes control. A player's name and art both open the picker.
// An online room is the same board with seats: each row is an ubu a player brought, and the server decides the rows.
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
    // Rows stay on the board once shown, so a slot turned off can be tapped back on. A new visit drops the empty tail.
    const shown = [0, 0];
    const trimRows = () => { for (const side of [0, 1]) shown[side] = inSide(side).reduce((last, s, n) => s.kind === 'off' ? last : n + 1, 1); };
    trimRows();
    // A room may still be waiting for someone on a side; its rink is sized as if they'd brought one ubu.
    // A tournament being set up fixes every side's size instead (ixCount).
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
      for (const side of [0, 1]) shown[side] = Math.min(SLOTS, rows[side].length);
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
    function controlButton(i, who) {
      const button = node('button', { type: 'button', className: 'board-who' }, who);
      if (room) {
        button.disabled = mine < 2;
        button.ariaLabel = 'Remove this ubu from your lineup';
        if (!button.disabled) button.append(gameUi.icon('x'));
        button.onclick = () => { if (mine > 1) changeMine(mine - 1, humans(sideOf(i)).findIndex(s => s.i === i)); };
        return button;
      }
      button.ariaLabel = who + ' · Change control';
      button.append(gameUi.icon('chevron-down'));
      const menu = $('board-control');
      gameUi.dropdown(button, menu, { prepare: () => {
        menu.replaceChildren(...KINDS.map(kind => {
          const label = kind === 'you' ? friend === sideOf(i) ? 'Friend' : 'You' : kind === 'cpu' ? 'CPU' : 'Off';
          return node('button', { type: 'button', disabled: !canAssign(i, kind),
            onclick: () => { menu.hidePopover(); assign(i, kind); }
          }, label, ...(kind === slots[i] ? [gameUi.icon('check')] : []));
        }));
      } });
      return button;
    }
    function addSlot(side) {
      if (room) { changeMine(mine + 1, mine); return; }
      const at = inSide(side)[shown[side]];
      if (!at) return;
      setSlot(at.i, 'cpu');
      shown[side]++;
      changed();
    }
    function toggleFriend(side) {
      if (friend === side) {
        friend = null;
        for (const { i } of humans(side)) setSlot(i, 'cpu');
      } else {
        friend = side;
        for (const team of [0, 1]) if (!humans(team).length) setSlot(lineup(team)[0].i, 'you');
      }
      hooks.friendChanged();
      changed();
    }
    const sprite = entry => entry?.model ? hooks.sprite(entry.model) : node('span', { className: 'board-art-empty' });
    // A room's row for someone else: a teammate's ubu shows, and an opponent's is a silhouette until kickoff.
    function roomRow({ kind, i }) {
      const { seat, n } = owners[i], name = room.names[seat] || 'Guest';
      const entry = kind === 'mate' ? hooks.mateEntry(room.rosters[seat]?.[n]) : null;
      const title = entry?.model?.parts.fullName ?? '', power = entry?.model ? hooks.superOf(entry, n) : null;
      const row = node('div', { className: 'board-row' }, sprite(entry),
        node('div', { className: 'board-cycle' }, node('strong', { textContent: title }),
          ...(power ? [node('small', {}, node('img', { src: power.icon, alt: '' }), node('span', { textContent: power.displayName }))] : []),
          node('span', { className: 'board-who', textContent: name })));
      row.dataset.kind = kind;
      row.toggleAttribute('data-absent', !room.connected[seat]);
      if (n === 0 && room.avatars?.[seat]) row.querySelector('.board-who').prepend(window.ubuAvatar.image(room.avatars[seat], name));
      // The host can remove a player, from their first row.
      if (room.hostSeat === room.seat && n === 0) row.append(Object.assign(node('button', { type: 'button', className: 'board-remove', onclick: () => hooks.roomRemove(seat, name) }, gameUi.icon('x')), { ariaLabel: `Remove ${name} from this room` }));
      return row;
    }
    function slotRow({ kind, i }) {
      if (kind === 'mate' || kind === 'foe') return roomRow({ kind, i });
      const side = sideOf(i), who = kind === 'off' ? 'Off' : kind === 'cpu' ? 'CPU' : friend === side ? 'Friend' : 'You';
      const place = humans(side).findIndex(s => s.i === i);
      const entry = kind === 'you' ? hooks.entry(side, place) : kind === 'cpu' ? hooks.cpuEntry(i) : null;
      const title = entry?.model?.parts.fullName ?? '', power = entry?.model ? hooks.superOf(entry, lineup(side).findIndex(s => s.i === i)) : null;
      const art = kind === 'you'
        ? Object.assign(node('button', { type: 'button', className: 'board-pick', onclick: () => hooks.pick(side, place) }, sprite(entry)), { ariaLabel: `Choose the ubu for this ${who} slot` })
        : kind === 'cpu' ? sprite(entry) : node('span', { className: 'board-art-empty' });
      const text = node(kind === 'you' ? 'button' : 'div', { className: 'board-cycle' }, node('strong', { textContent: title }),
        ...(power ? [node('small', {}, node('img', { src: power.icon, alt: '' }), node('span', { textContent: power.displayName }))] : []));
      if (kind === 'you') {
        text.type = 'button';
        text.onclick = () => hooks.pick(side, place);
      }
      const control = controlButton(i, who);
      const row = node('div', { className: 'board-row' }, art, text, control);
      row.dataset.kind = kind === 'you' && friend === side ? 'friend' : kind;
      if (kind === 'you' && place === 0 && room?.avatars?.[room.seat]) control.prepend(window.ubuAvatar.image(room.avatars[room.seat], who));
      return row;
    }
    // A side's CPU: Brain is how well it plays, Brawn how good its generated ubus are (a change rerolls them).
    function stepper(name, list, value, set, less, more) {
      const at = Math.max(0, list.findIndex(l => l.value === value));
      const button = (icon, label, by) => Object.assign(node('button', { type: 'button', disabled: !list[at + by], onclick: () => set(list[at + by].value) }, gameUi.icon(icon)), { ariaLabel: label });
      return node('div', { className: 'board-level' }, node('small', { className: 'board-level-name', textContent: name }),
        button('chevron-left', less, -1), node('span', { textContent: list[at].label }), button('chevron-right', more, 1));
    }
    const cpuSteppers = side => node('div', { className: 'board-cpu' },
      stepper('Brain', hooks.levels(), levelOf(side), value => { levels[side] = value; changed(); }, 'Easier CPU', 'Harder CPU'),
      stepper('Brawn', hooks.brawns(), brawns[side], value => { brawns[side] = value; hooks.brawnChanged(side); changed(); }, 'Weaker CPU ubus', 'Stronger CPU ubus'));
    function render() {
      const [left, right] = counts();
      $('board-cols').replaceChildren(...[0, 1].map(side => {
        const picker = humans(side).length ? hooks.teamPicker(side) : null;
        const col = node('div', { className: 'board-col' }, ...(picker ? [picker] : []), ...inSide(side).slice(0, shown[side]).map(slotRow));
        col.dataset.side = String(side);
        if (room) {
          const on = side === room.sides[room.seat];
          if (!on && room.sides.filter(s => s === side).length < SLOTS) col.append(node('button', { type: 'button', className: 'board-add', onclick: () => hooks.roomSide(side) }, gameUi.icon('arrows-shuffle'), node('span', { textContent: 'Switch to this side' })));
          if (on && roomSpace() > 0 && hooks.canAdd(side)) col.append(node('button', { type: 'button', className: 'board-add', onclick: () => addSlot(side) }, gameUi.icon('plus'), node('span', { textContent: 'Add' })));
        } else if (shown[side] < SLOTS) col.append(node('button', { type: 'button', className: 'board-add', onclick: () => addSlot(side) }, gameUi.icon('plus'), node('span', { textContent: 'Add' })));
        if (lineup(side).some(s => s.kind === 'cpu')) col.append(cpuSteppers(side));
        return col;
      }));
      $('board-heads').replaceChildren(...[[0, 'Saffron', left], [1, 'Amethyst', right]].map(([side, name, count]) => {
        const title = node('div', { className: 'board-title' }, node('strong', { textContent: name }), node('small', { textContent: String(count) }));
        const friendButton = node('button', { type: 'button', className: 'board-friend', textContent: 'Friend', onclick: () => toggleFriend(side) });
        friendButton.setAttribute('aria-pressed', String(friend === side));
        const head = room ? node('div', { className: 'board-head' }, title) : node('div', { className: 'board-head' }, title, friendButton);
        head.dataset.side = String(side);
        return head;
      }));
      renderRules();
    }
    function renderRules() {
      const mode = hooks.mode(), custom = hooks.custom(), current = rinkSize();
      $('rules-setup').hidden = custom;
      $('rink-auto').setAttribute('aria-pressed', String(choice.size === 'auto'));
      $('rink-sizes').replaceChildren(...Object.entries(Rules.RINK_SIZES).map(([id, s], n) => {
        const button = node('button', { type: 'button', disabled: !fits(mode, id), onclick: () => { choice.size = id; changed(); pushRules(); } },
          node('strong', { textContent: s.name }), node('small', { textContent: `${n * 2 + 1}–${n * 2 + 2} a side` }));
        button.setAttribute('aria-pressed', String(id === current));
        return button;
      }));
      $('goal-value').textContent = String(goals());
      const at = GOALS.indexOf(goals());
      $('goal-less').disabled = at <= 0;
      $('goal-more').disabled = at < 0 || at >= GOALS.length - 1;
    }
    const pushRules = () => { if (room) hooks.roomRules({ size: choice.size, goals: choice.target }); };
    $('rink-auto').onclick = () => { choice.size = choice.size === 'auto' ? rinkSize() : 'auto'; changed(); pushRules(); };
    const stepGoal = by => { const at = GOALS.indexOf(goals()); choice.target = GOALS[Math.max(0, Math.min(GOALS.length - 1, at + by))]; changed(); pushRules(); };
    $('goal-less').onclick = () => stepGoal(-1);
    $('goal-more').onclick = () => stepGoal(1);

    return {
      counts, humans, lineup, assign, rules, render, renderRules, rinkSize, goals,
      inRoom: () => Boolean(room),
      // Who a room's row belongs to, with their ubu when this player may see it.
      rowOwner: i => owners[i] ? { name: room.names[owners[i].seat] || 'Guest', entry: owners[i].kind === 'mate' ? hooks.mateEntry(room.rosters[owners[i].seat]?.[owners[i].n]) : null } : null,
      // Shows a room's seats, with this player bringing count ubus. The local board comes back on leaving.
      setRoom(view, count) {
        if (!room) { saved = { slots, friend, shown: [...shown], size: choice.size, target: choice.target }; friend = null; }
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
        shown.splice(0, 2, ...saved.shown);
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
        trimRows();
        render();
      },
      // Rules with their own team sizes (custom rules brought back) set how many ubus each side fields.
      fitCounts(sizes) {
        for (const side of [0, 1]) {
          const list = inSide(side);
          let spare = lineup(side).length - sizes[side];
          for (const { kind, i } of [...list].reverse()) if (spare > 0 && kind === 'cpu') { setSlot(i, 'off'); spare--; }
          for (const { kind, i } of [...list].reverse()) if (spare > 0 && kind === 'you' && legal(slots.map((k, n) => n === i ? 'off' : k), friend)) { setSlot(i, 'off'); spare--; }
          for (const { kind, i } of list) if (spare < 0 && kind === 'off') { setSlot(i, 'cpu'); spare++; }
        }
        trimRows();
      },
      // Sized rules being reopened bring their rink and goal choices with them.
      pin(from) { choice.size = from.size; choice.target = from.goals === Rules.RINK_SIZES[from.size].goals ? null : from.goals; },
      remember() { if (room) return; try { localStorage.setItem(KEY, JSON.stringify({ slots, levels, brawns, friend, size: choice.size, target: choice.target })); } catch {} }
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { create }; else root.ububallBoard = { create };
})(globalThis);
