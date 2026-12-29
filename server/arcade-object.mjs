import { DurableObject } from 'cloudflare:workers';
import Room from '../shared/arcade-room.js';

const day = 86400000, silence = 30000;
const reply = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error, status = 400) => reply({ error }, status);

// Only the authenticated Worker can reach this object. All moves travel through
// its CSRF and Activity membership checks. Sockets carry change notices only.
export class ArcadeRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    const sql = ctx.storage.sql;
    if (sql.exec("SELECT 1 FROM sqlite_master WHERE name='arcade'").toArray().length) {
      this.room = JSON.parse(sql.exec('SELECT data FROM arcade WHERE id=1').one().data);
    }
  }
  close(ws, code = 4000) {
    ws.serializeAttachment(null);
    try { ws.close(code, 'Arcade connection ended'); } catch {}
  }
  async save(now) {
    const r = this.room;
    r.state.revision++;
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO arcade (id,data) VALUES (1,?)', JSON.stringify(r));
    for (const ws of this.ctx.getWebSockets()) {
      if (!ws.deserializeAttachment()) continue;
      try { ws.send(String(r.state.revision)); } catch {}
    }
    await this.schedule(now);
  }
  seen(ws, a) {
    return Math.max(a.opened, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || 0);
  }
  async schedule(now) {
    const r = this.room;
    let next = Math.min(r.expires, Room.deadline(r.state) ?? Infinity);
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (a) next = Math.min(next, this.seen(ws, a) + silence, a.expires);
    }
    await this.ctx.storage.setAlarm(Math.max(now + 1, next));
  }
  async sweep(now) {
    const r = this.room;
    if (!r) return;
    if (now >= r.expires) {
      for (const ws of this.ctx.getWebSockets()) this.close(ws, 4004);
      this.room = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    let changed = Room.expire(r.state, now);
    const connected = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (!a) continue;
      if (now >= a.expires || now >= this.seen(ws, a) + silence || !r.owners.includes(a.owner)) this.close(ws);
      else connected.add(a.owner);
    }
    r.owners.forEach((owner, i) => {
      if (!connected.has(owner) && r.state.away[i] === null) {
        Room.presence(r.state, i, false, now);
        changed = true;
      }
    });
    if (changed) await this.save(now);
    return changed;
  }
  snapshot(i, now) {
    const r = this.room;
    return reply({ ...r.state, names: r.names, seat: i, closed: r.closed, now });
  }
  leave(i, now) {
    const r = this.room;
    if (Room.active(r.state)) Room.act(r.state, i, { action: 'resign' }, now);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.deserializeAttachment()?.owner === r.owners[i]) this.close(ws, 4004);
    }
    Room.presence(r.state, i, false, now);
    r.owners[i] = null;
    if (i === 0 || r.state.number) r.closed = true;
    else r.names[i] = null;
    if (!r.owners.some(Boolean)) r.expires = now + 1000;
  }
  async fetch(request) {
    const action = new URL(request.url).pathname.slice(1);
    const h = request.headers, owner = h.get('X-Match-Owner'), alias = h.get('X-Match-Alias');
    const instance = h.get('X-Match-Instance') || '';
    const name = decodeURIComponent(h.get('X-Match-Name') || '').slice(0, 64) || 'Guest';
    const data = request.method === 'POST' ? await request.json() : null;
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      await this.sweep(now);
      if (action === 'create') {
        if (this.room) return fail('Room already exists.', 409);
        let state;
        try { state = Room.create(data?.settings); } catch { return fail('Invalid Arcade settings.'); }
        state.away = [now, now];
        this.room = { state, owners: [owner, null], names: [name, null], instance, closed: false, expires: now + day };
        this.ctx.storage.sql.exec('CREATE TABLE arcade (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)');
        await this.save(now);
        return this.snapshot(0, now);
      }
      const r = this.room;
      if (!r) return fail('Room not found or expired.', 404);
      if (r.instance !== instance) return fail('Open this invite in the same Discord Activity.', 403);
      const s = r.state;
      let i = r.owners.indexOf(owner);
      if (action === 'join') {
        if (i < 0) {
          if (alias && r.owners.includes(alias)) {
            i = r.owners.indexOf(alias);
            for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()?.owner === alias) this.close(ws, 4004);
            Room.presence(s, i, false, now);
          } else {
            if (r.closed || r.owners[1] || s.number) return fail('Room full or closed.', 409);
            i = 1;
          }
          r.owners[i] = owner;
          r.names[i] = name;
          await this.save(now);
        }
        return this.snapshot(i, now);
      }
      if (i < 0) return fail('Join this room first.', 403);
      if (action === 'state') return this.snapshot(i, now);
      if (action === 'socket') {
        const [client, ws] = Object.values(new WebSocketPair());
        const existing = this.ctx.getWebSockets().filter(w => w.deserializeAttachment()?.owner === owner);
        // Only the current Discord launch can signal an intentional departure.
        if (instance) for (const old of existing) this.close(old, 4003);
        else if (existing.length >= 3) this.close(existing[0], 4003);
        this.ctx.acceptWebSocket(ws);
        ws.serializeAttachment({ owner, opened: now, expires: Number(h.get('X-Match-Expires')) || now + day });
        if (s.away[i] !== null) {
          Room.presence(s, i, true, now);
          await this.save(now);
        } else {
          ws.send(String(s.revision));
          await this.schedule(now);
        }
        return new Response(null, { status: 101, webSocket: client });
      }
      if (action === 'leave') {
        this.leave(i, now);
        await this.save(now);
        return reply({ left: true });
      }
      if (action !== 'action' || !data || typeof data.action !== 'string') return fail('Invalid action.');
      if (r.closed) return fail('Your opponent left the room.', 409);
      if (s.away[i] !== null || data.revision !== s.revision || data.number !== s.number) {
        return fail('The room changed. Check the board and try again.', 409);
      }
      try { Room.act(s, i, data, now, false, !r.owners[1]); } catch (error) { return fail(error.message); }
      r.expires = now + day;
      await this.save(now);
      return this.snapshot(i, now);
    });
  }
  async webSocketMessage(ws, message) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const r = this.room, a = ws.deserializeAttachment(), now = Date.now();
      if (!r || !a) return;
      const i = r.owners.indexOf(a.owner);
      if (message === 'leave' && r.instance && i >= 0 && a.expires > now) {
        this.leave(i, now);
        await this.save(now);
      } else {
        this.close(ws);
        await this.sweep(now);
      }
    });
  }
  async webSocketClose(ws) {
    return this.ctx.blockConcurrencyWhile(async () => {
      this.close(ws);
      await this.sweep(Date.now());
    });
  }
  webSocketError(ws) { return this.webSocketClose(ws); }
  alarm() {
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      if (!await this.sweep(now) && this.room) await this.schedule(now);
    });
  }
}
