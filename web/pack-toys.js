'use strict';
// Local, disposable wrapper physics. All lengths are in the artist's wrapper
// coordinates, velocities per second. Nothing here knows about a mint or a deal.
(() => {
  const limit = (v, max) => Math.max(-max, Math.min(max, v));
  const unit = v => Math.max(0, Math.min(1, v));
  const mix = (a, b, f) => a + (b - a) * f;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const nearest = (list, p) => list.reduce((a, b) => distance(a,p) < distance(b,p) ? a : b);
  const body = (x, y, r) => ({ x, y, r, vx: 0, vy: 0, angle: 0, spin: 0 });
  function spring(b, goal, stiffness, drag, dt) {
    b.speed += ((goal-b.value)*stiffness - b.speed*drag)*dt;
    b.value += b.speed*dt;
  }
  function move(b, dt, friction) {
    const damp = Math.exp(-friction * dt);
    b.x += b.vx * dt; b.y += b.vy * dt; b.angle += b.spin * dt;
    b.vx *= damp; b.vy *= damp; b.spin *= damp;
  }
  function bounds(b, w, h, bounce = .76) {
    let hit = 0;
    for (const [axis, v, size] of [['x','vx',w], ['y','vy',h]]) {
      const edge = limit(b[axis], size - b.r);
      if (b[axis] === edge) continue;
      if (b[v] * b[axis] > 0) {
        hit = Math.max(hit, Math.abs(b[v]));
        b[v] *= -bounce;
        b.spin += limit(b[v] * .004, 3);
      }
      b[axis] = edge;
    }
    return hit;
  }
  // Resolve penetration, then exchange just the closing component of velocity.
  // A held piece acts as a moving wall. Mass scales with area.
  function collide(a, b, hand, bounce, overlap = 0) {
    const dx = b.x-a.x, dy = b.y-a.y, gap = a.r+b.r-overlap;
    if (dx*dx+dy*dy >= gap*gap) return 0;
    const d = Math.hypot(dx,dy), x = d ? dx/d : 1, y = d ? dy/d : 0;
    const w = a === hand ? 0 : b === hand ? 1 : b.r*b.r / (a.r*a.r+b.r*b.r);
    const depth = gap-d;
    a.x -= x*depth*w; a.y -= y*depth*w;
    b.x += x*depth*(1-w); b.y += y*depth*(1-w);
    const speed = Math.max(0, (a.vx-b.vx)*x + (a.vy-b.vy)*y);
    const kick = speed * (1+bounce);
    a.vx -= x*kick*w; a.vy -= y*kick*w;
    b.vx += x*kick*(1-w); b.vy += y*kick*(1-w);
    const spin = limit(((a.vx-b.vx)*y - (a.vy-b.vy)*x)*.003, 2);
    a.spin -= spin*w; b.spin += spin*(1-w);
    return speed;
  }

  // Radius is proportional to the square root of the remaining shell area.
  // Keep splitting as long as both children will be visible.
  const minChipRadius = 4;
  // The shell's source coordinates stay fixed when a chip slides or spins.
  // Bisect the actual struck polygon, keeping the same broken edge on both children.
  function shellPart(poly, parent) {
    let area = 0, x = 0, y = 0;
    poly.forEach((a,i) => {
      const b = poly[(i+1)%poly.length], k = a.x*b.y - b.x*a.y;
      area += k; x += (a.x+b.x)*k; y += (a.y+b.y)*k;
    });
    x /= 3*area; y /= 3*area;
    const part = body(x,y,Math.sqrt(Math.abs(area) / (2*Math.PI)) * .88);
    const hull=outline(poly).map(p => ({u:p.x-x,v:p.y-y}));
    const extent=Math.max(...hull.map(p=>Math.hypot(p.u,p.v)));
    Object.assign(part, { poly, cx:x, cy:y, hull, extent });
    if (parent) {
      const c = Math.cos(parent.angle), s = Math.sin(parent.angle);
      part.x = parent.x + (x-parent.cx)*c - (y-parent.cy)*s;
      part.y = parent.y + (y-parent.cy)*c + (x-parent.cx)*s;
      part.angle = parent.angle;
      part.vx = parent.vx; part.vy = parent.vy;
    }
    return part;
  }
  // Use the hull of each shell fragment for contact. A narrow splinter can
  // glance off a neighbour at the tip and spin without its centre hitting it.
  function outline(poly) {
    const sorted=poly.slice().sort((a,b) => a.x-b.x || a.y-b.y);
    function chain(points) {
      const hull=[];
      for (const p of points) {
        while (hull.length>1) {
          const a=hull.at(-2), b=hull.at(-1);
          if ((b.x-a.x)*(p.y-a.y) > (b.y-a.y)*(p.x-a.x)) break;
          hull.pop();
        }
        hull.push(p);
      }
      return hull.slice(0,-1);
    }
    return chain(sorted).concat(chain(sorted.reverse()));
  }
  function hullBounds(b) {
    const c=Math.cos(b.angle), s=Math.sin(b.angle);
    let left=0,right=0,top=0,bottom=0;
    for (const p of b.hull) {
      p.x=c*p.u-s*p.v; p.y=s*p.u+c*p.v;
      left=Math.min(left,p.x); right=Math.max(right,p.x);
      top=Math.min(top,p.y); bottom=Math.max(bottom,p.y);
    }
    let hit=0;
    function wall(axis,v,lo,hi) {
      if (b[axis]>=lo && b[axis]<=hi) return;
      if ((b[axis]<lo && b[v]<0) || (b[axis]>hi && b[v]>0)) {
        hit=Math.max(hit,Math.abs(b[v]));
        b[v]*=-.75; b.spin*=-.73;
      }
      b[axis]=Math.min(hi,Math.max(lo,b[axis]));
    }
    wall('x','vx',-177-left,177-right);
    wall('y','vy',-154-top,151-bottom);
    b.left=b.x+left; b.right=b.x+right;
    b.top=b.y+top; b.bottom=b.y+bottom;
    return hit;
  }
  function hullContact(a,b,hand,contact) {
    const dx=b.x-a.x, dy=b.y-a.y;
    if (dx*dx+dy*dy > (a.extent+b.extent)**2) return;
    let depth=Infinity, nx,ny, x,y;
    for (const face of [a,b]) {
      const other=face===a ? b : a, sign=face===a ? 1 : -1;
      let p=face.hull.at(-1);
      for (const q of face.hull) {
        const u=q.y-p.y, v=p.x-q.x;
        let min=Infinity, vertex, edge;
        for (const z of other.hull) {
          const dot=u*z.x+v*z.y;
          if (dot<min) { min=dot; vertex=z; edge=null; }
          else if (dot===min) edge=z;
        }
        const overlap=(u*(p.x-sign*dx)+v*(p.y-sign*dy)-min)/Math.hypot(u,v);
        if (overlap<=0) return;
        if (overlap<depth) {
          depth=overlap;
          const scale=sign/Math.hypot(u,v);
          nx=u*scale; ny=v*scale;
          x=other.x+vertex.x; y=other.y+vertex.y;
          // A flat-on-flat hit acts through the middle of the shared edge.
          if (edge) {
            const along=(px,py)=>((px-x)*v-(py-y)*u)/(u*u+v*v);
            const start=along(face.x+p.x,face.y+p.y);
            const end=along(other.x+edge.x,other.y+edge.y);
            const mid=(Math.max(start-1,Math.min(0,end))+Math.min(start,Math.max(0,end)))/2;
            x+=mid*v; y-=mid*u;
          }
        }
        p=q;
      }
    }
    const ma=a===hand ? 0 : 1/(a.r*a.r), mb=b===hand ? 0 : 1/(b.r*b.r);
    const ra=(x-a.x)*ny-(y-a.y)*nx, rb=(x-b.x)*ny-(y-b.y)*nx;
    const speed=(a.vx-b.vx)*nx+(a.vy-b.vy)*ny+a.spin*ra-b.spin*rb;
    if (speed>0) {
      // Relative tangential speed at the actual contact, including both spins.
      const vx=a.vx-b.vx-a.spin*(y-a.y)+b.spin*(y-b.y);
      const vy=a.vy-b.vy+a.spin*(x-a.x)-b.spin*(x-b.x);
      contact(speed,a,b,'piece',x,Math.abs(vy*nx-vx*ny));
    }
    const push=depth/(ma+mb);
    a.x-=nx*push*ma; a.y-=ny*push*ma; b.x+=nx*push*mb; b.y+=ny*push*mb;
    if (speed<=0) return true;
    const ia=2*ma/(a.extent*a.extent), ib=2*mb/(b.extent*b.extent);
    const j=1.69*speed/(ma+mb+ra*ra*ia+rb*rb*ib);
    a.vx-=j*nx*ma; a.vy-=j*ny*ma; b.vx+=j*nx*mb; b.vy+=j*ny*mb;
    a.spin=limit(a.spin-j*ra*ia,12); b.spin=limit(b.spin+j*rb*ib,12);
    return true;
  }
  function shellPoint(b, p) {
    const c = Math.cos(b.angle), s = Math.sin(b.angle);
    return { x:(b.cx ?? 0)+(p.x-b.x)*c+(p.y-b.y)*s, y:(b.cy ?? 0)+(p.y-b.y)*c-(p.x-b.x)*s };
  }
  function inside(poly, p) {
    let odd = false;
    poly.forEach((a,i) => {
      const b = poly[(i+1)%poly.length];
      if ((a.y>p.y) !== (b.y>p.y) && p.x < a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y)) odd = !odd;
    });
    return odd;
  }
  // Allow a fingertip to miss a thin edge, but don't split a distant chip
  // just because its centre is the nearest one to an empty patch of ice.
  function pickChip(pieces, p) {
    const hit=pieces.findLast(b => inside(b.poly,shellPoint(b,p)));
    if (hit) return hit;
    let best, gap=16;
    for (const b of pieces) {
      if (distance(b,p)>b.extent+gap) continue;
      const q=shellPoint(b,p);
      let a=b.poly.at(-1);
      for (const z of b.poly) {
        const x=z.x-a.x, y=z.y-a.y;
        const t=unit(((q.x-a.x)*x+(q.y-a.y)*y)/(x*x+y*y || 1));
        const d=Math.hypot(q.x-a.x-t*x,q.y-a.y-t*y);
        if (d<gap) { gap=d; best=b; }
        a=z;
      }
    }
    return best;
  }
  // Projected outlines of the two open wafers, relative to their old
  // fold pivots. Keep the offset so the print turns about the actual mass.
  function cookiePieces() {
    return [
      [[-82,76],[-80,33],[-67,1],[-48,-24],[-20,-48],[1,-56],[18,-58],[25,-55],
       [22,-34],[6,10],[-10,61],[-35,73],[-61,79],[-78,81]],
      [[10,-100],[38,-98],[63,-89],[84,-74],[98,-56],[104,-37],[101,-10],[87,14],
       [65,34],[37,51],[5,63],[-10,66],[-22,64],[-26,52],[-26,40],[-15,-9],[0,-47]]
    ].map((vertices,i) => {
      const b=shellPart(vertices.map(([x,y]) => ({x,y})));
      b.x+=i ? 59 : -65; b.y+=i ? 45 : -8;
      b.vx=i ? 55 : -55;
      return b;
    });
  }
  function split(part, point) {
    const poly = part.poly;
    // Try several orientations near an edge so a tap on the rim still breaks a useful chip.
    for (let attempt=0; attempt<5; attempt++) {
      const angle = Math.random()*Math.PI, x = Math.cos(angle), y = Math.sin(angle);
      const cuts = [];
      poly.forEach((a,i) => {
        const b = poly[(i+1)%poly.length];
        const u = (a.x-point.x)*y - (a.y-point.y)*x, v = (b.x-point.x)*y - (b.y-point.y)*x;
        if ((u>0) === (v>0)) return;
        const t = u/(u-v);
        cuts.push({ i, x:mix(a.x,b.x,t), y:mix(a.y,b.y,t) });
      });
      if (cuts.length !== 2) continue;
      const [a,b] = cuts, seam = [a];
      for (const end of [point,b]) {
        const start = seam.at(-1), n = Math.ceil(distance(start,end)/12);
        for (let j=1; j<n; j++) {
          const h = (Math.random()-.5)*Math.min(13,part.r*.44)*Math.min(1,j*.6,(n-j)*.6);
          seam.push({x:mix(start.x,end.x,j/n)+y*h, y:mix(start.y,end.y,j/n)-x*h});
        }
        seam.push(end);
      }
      if (seam.slice(1,-1).some(p => !inside(poly,p))) continue;
      const l = shellPart([...poly.slice(0,a.i+1), ...seam, ...poly.slice(b.i+1)], part);
      const r = shellPart([...poly.slice(a.i+1,b.i+1), ...seam.slice().reverse()], part);
      if (Math.min(l.r,r.r) >= minChipRadius) return [l,r];
    }
    return null;
  }

  // A chain of fixed-length links, solved in both directions. One end can stay
  // stitched to the wrapper, and the player can pick up any link after release.
  function stringStep(points, dt, grip, anchor, length, width, height) {
    for (const p of points) {
      if (p === grip || p === anchor) continue;
      p.vy += dt * (anchor ? 820 : 0);
      move(p,dt,anchor ? 4 : 2.2);
    }
    // Satin doubles back easily and flutters at the loose end.
    for (let pass=0; pass<8; pass++) {
      for (const span of [4,2,1]) for (let k=span; k<points.length; k++) {
        const i = pass%2 ? points.length-1-k+span : k, a=points[i-span], b=points[i];
        const d = distance(a,b) || .001;
        const rest = length * (span===1 ? 1 : span===2 ? 1.68 : 2.75);
        if (span>1 && d>=rest) continue;
        const f = (d-rest)/d, x = (b.x-a.x)*f, y = (b.y-a.y)*f;
        const fixedA = a===grip || a===anchor, fixedB = b===grip || b===anchor;
        const wa = fixedA ? 0 : fixedB ? 1 : .5, wb = fixedB ? 0 : fixedA ? 1 : .5;
        a.x += x*wa; a.y += y*wa; b.x -= x*wb; b.y -= y*wb;
      }
      for (const p of points) bounds(p,width,height,.35);
    }
    for (const p of points) {
      if (p !== grip && p.lastX != null) {
        p.vx = limit((p.x-p.lastX)/dt,1250); p.vy = limit((p.y-p.lastY)/dt,1250);
      }
      p.lastX=p.x; p.lastY=p.y;
    }
  }

  // The front crimp hides each ubu until it clears the mouth. At that instant
  // the same body passes from the launch animation to the contact solver.
  function packShots(count,wide,drag,fromRight) {
    // Carry a little of the final swipe into the spray.
    const across=limit((drag?.vx || 0)*.2,125);
    const up=limit((drag?.vy || 0)*.12,105);
    return Array.from({length:count},(_,n) => {
      const outside=n%2 ? count-1-(n-1)/2 : n/2;
      const index=fromRight ? count-1-outside : outside;
      const side=(index-(count-1)/2)/Math.max(1,(count-1)/2);
      const b=wide ? body(side*132,-55,43) : body(side*54,-70,30);
      b.index=index;
      b.exit=.27+.20*n/Math.max(1,count-1);
      b.vx=side*(wide ? 360 : 510)+across;
      b.vy=-460+155*Math.abs(side)+up;
      b.angle=-side*.66;
      b.spin=(side || -.6)*4+across*.015;
      return b;
    });
  }

  // Share the preference across Mint and practice. Keep it for the current
  // page even when this browser disallows storage.
  const fidgetKey = 'ububall:pack-fidget';
  let fidgetMode = false, storageUnavailable = false;
  function create({ id, rule, lab, count, balls, shell, surface, key, fidget, position, reduced, feedback, paint, onAction, opening }) {
    const steps = rule.steps || Math.max(1,count-1);
    const press = 1/Math.min(steps,id === 'starter' ? 2 : 4);
    const distanceForOpen = (rule.distance || 1) * (id === 'blob' ? steps : 1);
    const initialMotion = !reduced.matches;
    const hint = initialMotion || lab ? rule.hint : 'Tap the pack or hold the button';
    const now = performance.now();
    const g = {
      x:0, y:0, p:0, turn:0, step:0, hit:-1e6, action:rule.action, hint,
      drag:null, ready:false, parts:[], cracks:[], dents:[], pendingTears:[], rope:[], lift:0, snap:0,
      ends:[body(0,0,0),body(0,0,0)], wax:body(0,28,28), splat:-1e6,
      lid:body(6,-49,23), paper:body(0,18,15), thrown:false
    };
    if (id === 'egg') g.parts.push(shellPart(shell));
    if (id === 'gift') {
      g.lid.hull=[[-124,-5],[-82,-32],[126,-32],[126,4],[84,31],[-124,31]].map(([u,v]) => ({u,v}));
    }
    if (id === 'booster') g.folds = Array.from({length:8}, () => ({value:0,speed:0}));
    if (opening) g.burst=0;
    if (id === 'gumball') g.parts = balls.map(p => body(p.x,p.y+10,25));
    if (id === 'blob') g.parts = Array.from({length:count},(_,i) => {
      const a = i*2*Math.PI/count - Math.PI/2;
      const b = body(Math.cos(a)*(48+12*Math.sin(i*3)), count===1 ? 0 : Math.sin(a)*(43+12*Math.cos(i*2)), 25);
      b.bonds=new Set();
      return b;
    });
    if (id === 'gift' || id === 'starter') {
      if (id==='starter') g.fromRight=false;
      g.rope = id==='starter' ? Array.from({length:25},(_,i) => body(-262+524*i/24,-114,16))
        : Array.from({length:19},(_,i) => body(6+Math.sin(i*.6)*8,-68+i*10,6));
    }
    let target=0, last=now, until=0, spin=0, hand=null, idle=now, remainder=0;
    let repeat, held=false, repeated=false, switching=false, clickedReady=false;
    const abort = new AbortController(), options = {signal:abort.signal};
    let done;
    g.done = new Promise(resolve => { done=resolve; });
    function wake(ms=650) {
      const time = performance.now();
      if (time > until) last = time;
      until = Math.max(until,time+ms);
      paint();
    }
    // A pile of chips can touch hundreds of times in the solver. Keep the
    // strongest hit in a short window, and use the others to texture its tail.
    let hit, contacts=0, nextHit=0, nextBrush=0, nextGesture=0;
    const contactThreshold=id==='egg' ? 31 : id==='blob' ? 340 : 65;
    function contact(speed,a,b,surface='edge',x=a.x,slip=0) {
      if (speed<contactThreshold || reduced.matches) return;
      const size=Math.min(a.r,b?.r ?? a.r);
      const weight=id==='egg' ? .36+.64*Math.sqrt(unit(size/48)) : 1;
      const strength=weight*speed;
      contacts++;
      if (!hit || strength>hit.strength) {
        hit={strength, surface, x, radius:a.r, otherRadius:b?.r, glance:slip/(speed+slip)};
      }
    }
    function soundMotion(time) {
      if (hit && time>=nextHit) {
        hit.scatter=Math.min(4,contacts-1);
        feedback('bump',1,unit(Math.pow(hit.strength/1050,.72)),hit);
        hit=null; contacts=0; nextHit=time+30;
      }
      if (time<nextBrush) return;
      // A loose ribbon keeps fluttering after the finger comes off. Track
      // the fastest free link, so holding the other end still is quiet.
      const chips=id==='egg';
      const moving=chips ? g.parts : id==='plastic' ? g.ends : g.rope;
      if (!moving.length || (!g.ready && id!=='plastic')) return;
      nextBrush=time+55+Math.random()*30;
      const threshold=chips ? 90 : 180;
      let fastest, speed=threshold;
      for (const b of moving) {
        if (b===g.drag?.end || (!chips && b===hand)) continue;
        const v=Math.hypot(b.vx,b.vy);
        if (v>speed) { speed=v; fastest=b; }
      }
      if (!fastest) return;
      if (chips) feedback('slide',1,unit((speed-threshold)/850),{x:fastest.x,radius:fastest.r});
      else gesture('rustle',(speed-threshold)/1450,{x:fastest.x,loose:true,reverse:fastest.vy<0});
    }
    function gesture(kind,force,details={}) {
      const time=performance.now();
      if (time<nextGesture && !details.finish) return;
      nextGesture=time+35+Math.random()*22;
      feedback(kind,g.step,unit(force),details);
    }
    function ready(value=true) {
      if (value === g.ready) return;
      g.ready = value;
      g.action = value ? 'Reveal' : rule.action;
      g.hint = value ? (initialMotion || lab ? rule.play : 'Ready to reveal') : hint;
      idle = performance.now();
      wake(2300);
      onAction?.();
    }
    function grab(b) {
      hand = b;
      g.drag.ox = b.x-g.x; g.drag.oy = b.y-g.y;
      b.vx = b.vy = b.spin = 0;
    }
    function progress(p,reverse=p<g.p) {
      const prev = g.p;
      g.p = p > 1-1e-7 ? 1 : unit(p);
      if (id==='starter') foldStrip();
      const step = Math.floor(g.p*steps+1e-7);
      if (step !== g.step) {
        g.step = step;
        g.hit = performance.now();
        if (id !== 'egg' && id !== 'foil') {
          const speed=g.drag ? Math.hypot(g.drag.vx,g.drag.vy) : Math.abs(spin) || 410;
          const force=id==='cookie' ? .25+.5*g.p : .28+.5*unit(speed/1100);
          const x=id==='starter' ? tearX() : id==='envelope' ? g.wax.x : undefined;
          gesture('wrap',g.p===1 ? 1 : force,{x, reverse, finish:g.p===1, progress:g.p});
        }
      }
      if (id === 'gumball') {
        g.turn = g.p;
        for (const b of g.parts) {
          b.vx += (g.p-prev)*(b.y-20)*-8;
          b.vy -= Math.abs(g.p-prev)*(350+Math.abs(b.x)*8);
        }
      }
      if (!g.ready && g.p === 1) {
        if (opening) {
          const wide=id==='starter';
          g.shots=packShots(count,wide,g.drag,g.fromRight);
          if (reduced.matches) {
            g.burst=1;
            for (const b of g.shots) {
              const angle=b.index*2*Math.PI/count;
              Object.assign(b,body((wide ? 165 : 99)*Math.sin(angle),-99*Math.cos(angle),b.r));
              g.parts.push(b);
            }
          } else {
            g.burst=opening.start;
            opening.play();
            wake(4100);
          }
        }
        if (id === 'egg' || id === 'gumball') {
          g.parts.forEach((b,i) => {
            b.vx += b.x*2.5 + Math.cos(i*4)*90;
            b.vy += id==='egg' ? b.y*2 : (i<3 ? 245 : -180);
            b.spin = Math.sin(i*5)*3;
          });
        }
        if (id === 'gift') { g.lid.vy = -238; g.lid.spin = -.54; }
        if (id === 'cookie') {
          g.parts = cookiePieces();
          g.paper.vy = -315;
        }
        if (id === 'envelope') {
          g.thrown=true;
          g.wax.spin = limit((g.wax.vx-g.wax.vy)*.018,16);
        }
        ready();
      } else if (g.p < .95 && g.ready) ready(false); // Ignore a little fingertip jitter at the stop.
    }
    function crack(p, part) {
      const pieces = g.parts;
      const local = shellPoint(part,p);
      const point = inside(part.poly,local) ? local : {x:part.cx,y:part.cy};
      let cut;
      if (part.r >= Math.SQRT2 * minChipRadius) {
        cut = split(part,point);
        if (!cut) cut = split(part,{x:part.cx,y:part.cy});
      }
      if (cut) {
        // Hairlines radiate from the contact, staying in the shell's print space.
        for (let i=0;i<3 && part.r>12;i++) {
          const angle=i*2.094+Math.random(), ray=[point];
          for (let j=1;j<=5;j++) {
            const length=j*Math.min(7,part.r*.13);
            const p={x:point.x+Math.cos(angle)*length+Math.random()*4-2,
              y:point.y+Math.sin(angle)*length+Math.random()*4-2};
            if (!inside(part.poly,p)) break;
            ray.push(p);
          }
          if (ray.length>1) g.cracks.push(ray);
        }
        pieces.splice(pieces.indexOf(part),1,...cut);
        if (g.ready) for (const b of cut) {
          b.vx += (b.x-part.x)*7; b.vy += (b.y-part.y)*7; b.spin = (b.x-part.x)*.14;
        }
      } else {
        part.vx += (part.x-p.x)*9; part.vy -= 150; part.spin += 4;
      }
      g.hit=performance.now();
      progress(g.p+press+1e-8);
      feedback(cut ? 'crack' : 'bump',g.step,cut ? .65+.32*unit(part.r/78) : .36,{x:p.x,radius:part.r});
      return cut ? nearest(cut,p) : part;
    }
    function dent(p) {
      const scale = Math.max(1,Math.hypot(p.x/108,p.y/114));
      const point = {x:p.x/scale,y:p.y/scale,angle:Math.random()*6.28,depth:1,value:.2,speed:19};
      // Repressing the same spot deepens it. The finite face and minimum
      // spacing bound the number of dents without erasing earlier work.
      const old = g.dents.find(d => distance(d,point)<9);
      if (old) { old.depth=Math.min(old.depth+.55,2.6); old.speed=14; }
      else g.dents.push(point);
      if (g.drag) g.drag.dent=old || point;
      g.hit = performance.now();
      feedback('wrap',g.step+1,.5,{x:point.x,depth:(old || point).depth});
      progress(g.p+press+1e-8);
    }
    function rip(d) {
      const a = d.rip.at(-1), len = distance(a,g);
      if (len < 7) return;
      const n = Math.min(36, Math.ceil(len/11));
      // Only movement across the foil counts, including fast swipes that
      // start and end outside the rim in a single pointer event.
      let torn=0;
      for (let i=1;i<=n;i++) {
        const u=(i-.5)/n;
        if (Math.hypot(mix(a.x,g.x,u)/112,mix(a.y,g.y,u)/118)<1) torn+=len/n;
        const jag = i===n ? 0 : (Math.random()-.5)*6;
        d.rip.push({x:mix(a.x,g.x,i/n)+jag,y:mix(a.y,g.y,i/n)-jag});
      }
      // Commit long drags in strips, carrying the endpoint into the next strip.
      if (d.rip.length>=96) {
        g.pendingTears.push(d.rip);
        d.rip=[d.rip.at(-1)];
      }
      if (torn) {
        gesture('tear',.21+Math.hypot(d.vx,d.vy)/1550);
        progress(g.p+torn/210);
      }
    }
    function twist(amount) {
      if (id==='plastic') {
        g.turn = (g.turn + amount)%1;
        progress(g.p+Math.abs(amount),amount<0);
        g.ends.forEach((end,i) => {
          end.vy = limit(end.vy+amount*(i ? 2100 : -2100),900);
        });
        if (g.ready) {
          const speed=Math.abs(g.drag?.vy ?? spin);
          if (speed>25) gesture('wrap',.12+speed/1700,{reverse:amount<0,loose:true});
        }
      } else progress(g.p+amount);
    }
    function stroke(amount) {
      if (id==='plastic' || id==='gumball') { twist(amount); return; }
      if (id==='blob') {
        // Draw out one color per press, then part the final pair. A quick
        // impulse alone lets the attraction pull them right back together.
        const t=(g.p+amount)*steps;
        g.parts.forEach((b,i) => {
          const pull=unit(t-Math.min(i,steps-1));
          if (!pull) return;
          const a=i*2*Math.PI/count-Math.PI/2;
          b.vx=(Math.cos(a)*110-b.x)*pull*17;
          b.vy=(Math.sin(a)*110-b.y)*pull*17;
        });
      }
      if (id==='gift') {
        const end = g.rope.at(-1);
        end.x = Math.sin((g.p+amount)*2.5)*145; end.y = -60+185*(g.p+amount);
      }
      if (id==='envelope') {
        // Continue from the actual seal if a press catches it mid-return.
        g.wax.x += amount*(55+62*(2*g.p+amount)); g.wax.y -= 93*amount;
        g.wax.vx=760; g.wax.vy=-580;
      }
      if (id==='starter') {
        const tip=g.rope[0];
        tip.x+=(g.fromRight ? -1 : 1)*340*amount;
        tip.y-=38*amount;
      }
      progress(g.p+amount);
      // Button-driven arcs follow the same bit of moving material as a finger.
      const tip=id==='envelope' ? g.wax : id==='gift' ? g.rope.at(-1) :
        id==='blob' ? g.parts[Math.max(0,g.step-1)] : null;
      if (tip) { g.x=tip.x; g.y=tip.y; }
      if (id==='starter') { g.x=tearX(); g.y=-96; }
      if (id==='booster') g.y=150-128*g.p;
    }
    g.tap = (allowReveal=false) => {
      if (g.drag || !g.action) return;
      if (g.ready) {
        if (allowReveal && !held) {
          if (g.burst && g.burst<opening.empty) g.revealAfterPop=true;
          else g.end();
        }
        return;
      }
      wake(2200);
      if (lab) { lab.press(reduced.matches); return; }
      if (id==='egg') {
        const b = g.parts.reduce((a,b) => a.r>b.r ? a : b);
        g.x=b.x+Math.cos(g.step*2)*b.r*.34; g.y=b.y+Math.sin(g.step*2)*b.r*.34+4;
        crack({x:g.x,y:g.y-4},b);
      } else if (id==='foil') {
        [g.x,g.y] = [[-23,-17],[23,-17],[0,26]][g.step];
        dent(g);
      } else {
        spin=0; g.returning=false;
        target=Math.min(1,Math.max(g.p,target)+press);
      }
      if (reduced.matches) {
        // Practice still shows the result of each press. Advance to a
        // settled pose without painting or playing the intervening impacts.
        for (let i=0;i<84;i++) simulate(1/120,now);
      }
    };

    function down(e) {
      if (!e.isPrimary || e.button!==0 || g.drag || held || g.revealAfterPop) return;
      Object.assign(g, position(e));
      surface.setPointerCapture(e.pointerId);
      const d = g.drag = { id:e.pointerId, x:g.x, y:g.y, time:e.timeStamp,
        travel:0, vx:0, vy:0, ready:g.ready };
      spin=target=0;
      wake(2200);
      if (reduced.matches) return;
      if (lab) { lab.down(d); return; }
      switch (id) {
        case 'egg': {
          const p = {x:g.x,y:g.y-4};
          const piece = pickChip(g.parts,p);
          if (piece) grab(g.ready ? piece : crack(p,piece));
          break;
        }
        case 'foil':
          if (Math.hypot(g.x/125,g.y/131)<=1) dent(g);
          d.rip = [{x:g.x,y:g.y}];
          break;
        case 'blob':
          grab(nearest(g.parts,g));
          break;
        case 'starter':
          if (!g.ready) {
            if (!g.p && g.fromRight !== (g.x>0)) {
              g.fromRight=g.x>0;
              g.rope.reverse();
            }
            grab(g.rope[0]);
            break;
          }
          // Loose ubus sit in front of the strip and get first pick.
          // fall through
        case 'booster':
          if (g.parts.length) {
            const b=nearest(g.parts,g);
            if (distance(b,g)<=b.r+10) grab(b);
          }
          if (!hand && id==='starter') {
            const link=nearest(g.rope,g);
            if (distance(link,g)<30) grab(link);
          }
          break;
        case 'gumball': {
          const ball=nearest(g.parts,g);
          const rim=Math.abs(g.y-46)<13 && Math.abs(g.x)<118;
          if (g.ready && distance(ball,g)<(rim ? ball.r : 36)) grab(ball);
          break;
        }
        case 'plastic':
          if (Math.abs(g.x)>113) d.end=g.ends[+(g.x>0)];
          break;
        case 'gift':
          if (g.ready && distance(nearest(g.rope,g),g)>24) grab(g.lid);
          else {
            grab(g.ready ? nearest(g.rope,g) : g.rope.at(-1));
            if (!g.ready) d.ox=d.oy=0;
          }
          break;
        case 'cookie':
          if (g.ready) {
            const wafer=g.parts.findLast(b => inside(b.poly,shellPoint(b,g)));
            const slip=shellPoint(g.paper,g);
            if (wafer) grab(wafer);
            else if (Math.abs(slip.x)<117 && Math.abs(slip.y)<32) grab(g.paper);
            else grab(nearest(g.parts,g));
          }
          break;
        case 'envelope':
          if (g.thrown) {
            g.thrown=false;
            Object.assign(g.wax,body(0,28,28)); progress(0); g.splat=performance.now();
            feedback('splat',1,.8);
          }
          g.returning=false; grab(g.wax);
          break;
      }
    }
    function drag(e) {
      const d = g.drag;
      if (!d || e.pointerId!==d.id || reduced.matches) return;
      Object.assign(g,position(e));
      const x=g.x-d.x, y=g.y-d.y, len=Math.hypot(x,y);
      if (len<.35) return;
      // Filter over the last few pointer samples, with no carry-over after a pause.
      const ms=Math.max(6,e.timeStamp-d.time), weight=d.travel ? 1-Math.exp(-ms/24) : 1;
      d.vx=mix(d.vx,limit(x*1000/ms,1650),weight); d.vy=mix(d.vy,limit(y*1000/ms,1650),weight);
      d.time=e.timeStamp; d.travel+=len; d.x=g.x; d.y=g.y;
      if (lab) { lab.drag(d,x,y); return; }
      if (hand && (id!=='egg' || g.ready)) {
        // Keep the caught point under the finger as an off-centre pull
        // turns the object. The other end can still swing into its neighbors.
        if (hand.hull || hand===g.paper || id==='gumball' || (opening && g.parts.includes(hand))) {
          const delta=limit((d.oy*x-d.ox*y)*.00013,.13);
          const c=Math.cos(delta),s=Math.sin(delta);
          [d.ox,d.oy]=[c*d.ox-s*d.oy,s*d.ox+c*d.oy];
          hand.angle+=delta;
        }
        hand.x=g.x+d.ox; hand.y=g.y+d.oy;
        hand.vx=d.vx; hand.vy=d.vy;
      }
      switch (id) {
        case 'foil': rip(d); break;
        case 'plastic':
          twist(y/distanceForOpen);
          if (d.end) { d.end.y=limit(d.end.y+y,76); d.end.x=limit(d.end.x+x,49); }
          break;
        case 'gumball':
          if (!hand) twist(x/distanceForOpen);
          break;
        case 'booster':
          if (!g.ready) progress(g.p-y/distanceForOpen);
          break;
        case 'starter':
          if (!g.ready) {
            progress(g.p+Math.max(Math.abs(x),.5*len)/distanceForOpen);
            g.hit=performance.now();
          } else if (g.rope.includes(hand)) gesture('rustle',Math.hypot(d.vx,d.vy)/1700,{x:g.x});
          break;
        case 'envelope':
          progress(Math.min(.97,distance(g.wax,{x:0,y:28})/100));
          break;
        case 'gift': case 'blob':
          progress(g.p+len/distanceForOpen);
          if (id==='blob' && g.ready) gesture('wrap',Math.hypot(d.vx,d.vy)/1800);
          break;
        case 'cookie':
          if (!g.ready) progress(g.p+len/340);
          else if (hand===g.paper) gesture('rustle',Math.hypot(d.vx,d.vy)/1700);
          break;
      }
      wake(2000);
    }
    function release(e) {
      const d=g.drag;
      if (!d || (e && e.pointerId!==d.id)) return;
      const up=e?.type==='pointerup';
      if (up) drag(e);
      if (d.rip?.length>1) g.pendingTears.push(d.rip);
      const tap = up && d.travel < 5;
      const fresh=up ? unit(1-(e.timeStamp-d.time)/95) : 0;
      const vx=d.vx*fresh, vy=d.vy*fresh;
      if (hand) {
        hand.vx=vx; hand.vy=vy;
        hand.spin=limit((d.oy*vx-d.ox*vy)*.00065+vx*.003,10);
      }
      g.drag=null;
      idle=performance.now();
      if (reduced.matches) { if (up && !g.ready) g.tap(); }
      else if (lab) lab.up(d,vx,vy,tap,up);
      else if (id==='egg') {
        if (d.ready && tap && hand) crack({x:g.x,y:g.y-4},hand);
      } else if (id==='envelope') {
        if (d.travel>=24 && Math.hypot(vx,vy)>430) progress(1);
        else {
          g.wax.vx=g.wax.vy=0;
          g.returning=!d.ready || d.travel>1;
        }
      } else if (id==='plastic' || (id==='gumball' && !hand)) {
        if (tap && !d.ready && !d.end) g.tap();
        else spin=limit(id==='plastic' ? vy : vx,1450);
      } else if (tap && !d.ready && !g.ready && id!=='foil' && (id!=='cookie' || d.travel<2)) g.tap();
      else if (tap && hand) {
        hand.vx=limit((hand.x-g.x)*12,280); hand.vy=-340; hand.spin=4;
        const paper=hand===g.paper || g.rope.includes(hand);
        feedback(paper ? 'rustle' : 'bump',1,.5,{x:hand.x,radius:hand.r});
      }
      if (id==='starter' && g.ready && g.rope.includes(hand)) {
        // Release the folded sheet as a whole, with a little off-centre turn.
        const {vx,vy,spin}=hand;
        for (const p of g.rope) {
          p.vx=vx*.48-(p.y-hand.y)*spin*.2;
          p.vy=vy*.48+(p.x-hand.x)*spin*.2;
        }
      }
      hand=null;
      wake(3600);
    }
    function pieces(dt) {
      const gum=id==='gumball', soft=id==='blob', biscuit=id==='cookie';
      if (gum) {
        g.lift=mix(g.lift,+g.ready,1-Math.exp(-dt*13));
      }
      const dome = gum && !g.ready;
      for (const b of g.parts) {
        if (b===hand) {
          b.vx*=Math.exp(-dt*16); b.vy*=Math.exp(-dt*16);
        } else {
          if (dome) b.vy+=1380*dt;
          move(b,dt,soft ? 6.4 : dome ? 1.5 : biscuit ? 2.8 : 1.12);
        }
        if (id==='egg' || biscuit) contact(hullBounds(b),b);
        if (soft) {
          // The powder stretches along its velocity, then settles back into a bead.
          const speed = Math.hypot(b.vx,b.vy);
          const amount = Math.min(.46, speed*.00036+(b===hand ? .24 : 0));
          b.stretch = mix(b.stretch || 0, amount, 1-Math.exp(-dt*16));
          if (speed>50) b.axis=Math.atan2(b.vy,b.vx);
        }
      }
      if (id==='egg' || biscuit) {
        // Sweep along the ice, testing only overlapping bounds against the
        // detailed hulls. Leave the original painting and picking order alone.
        const sweep=g.parts.slice().sort((a,b) => a.left-b.left);
        for (let pass=0; pass<2; pass++) {
          for (let i=0;i<sweep.length;i++) {
            const a=sweep[i];
            for (let j=i+1;j<sweep.length && sweep[j].left<=a.right;j++) {
              const b=sweep[j];
              if (a.bottom>=b.top && b.bottom>=a.top && hullContact(a,b,hand,contact)) {
                // If a wall blocks separation, give the displacement back
                // to the other piece, even when a finger is pushing it.
                const ax=a.x, ay=a.y, bx=b.x, by=b.y;
                contact(hullBounds(a),a); contact(hullBounds(b),b);
                if (ax!==a.x || ay!==a.y) {
                  b.x+=a.x-ax; b.y+=a.y-ay; hullBounds(b);
                } else if (bx!==b.x || by!==b.y) {
                  a.x+=b.x-bx; a.y+=b.y-by; hullBounds(a);
                }
              }
            }
          }
        }
        return;
      }
      for (let pass=0; pass<(dome ? 5 : 2); pass++) {
        g.parts.forEach((a,i) => {
          for (let j=0; j<i; j++) {
            const b=g.parts[j];
            if (soft && !pass) {
              const d=distance(a,b);
              if (d>118) a.bonds.add(b);
              if (d<91 && a.bonds.delete(b)) contact(360+.4*Math.hypot(a.vx-b.vx,a.vy-b.vy),a,b,'merge',(a.x+b.x)/2);
              if (d>46 && d<104) {
                const k = (d-46)*(104-d)*dt*.83/d;
                const x=(b.x-a.x)*k, y=(b.y-a.y)*k;
                if (a!==hand) { a.vx+=x; a.vy+=y; }
                if (b!==hand) { b.vx-=x; b.vy-=y; }
              }
            }
            contact(collide(a,b,hand,soft ? .16 : .79,soft ? 9 : 0),a,b,'piece',(a.x+b.x)/2);
          }
          if (dome) {
            // The half-shell sweeps loose balls back in as the rim tightens.
            const top = 10-g.p*12, d = Math.hypot(a.x,a.y-top);
            const radius=86+158*g.lift, floor=-15+164*g.lift;
            if (d>radius) {
              const nx=a.x/d, ny=(a.y-top)/d;
              const speed=Math.max(0,a.vx*nx+a.vy*ny);
              contact(speed,a,null,'dome');
              a.x=radius*nx; a.y=top+radius*ny;
              a.vx-=1.72*speed*nx; a.vy-=1.72*speed*ny;
            }
            if (a.y > floor) {
              contact(a.vy,a,null,'rim');
              a.y=floor; a.vy=Math.min(a.vy,-.68*a.vy); a.vx*=.97;
            }
          } else if (id==='starter') contact(bounds(a,264,148),a);
          else contact(bounds(a,soft ? 148 : 174,soft ? 140 : 160),a);
        });
      }
    }
    const tearX = () => (g.fromRight ? -1 : 1)*(524*g.p-262);
    // A single moving fold takes up slack between the fingers and the
    // advancing tear. Both spans together always use the freed foil length.
    function foldStrip() {
      if (!g.p) return;
      const strip=g.rope, step=524/(strip.length-1);
      const last=Math.ceil(g.p*(strip.length-1)), length=g.p*524;
      const tip=strip[0], root=strip[last];
      root.x=tearX();
      bounds(tip,281,165,0);
      const dx=tip.x-root.x, dy=tip.y-root.y, d=Math.hypot(dx,dy);
      if (d>length) {
        tip.x=root.x+dx*length/d;
        tip.y=root.y+dy*length/d;
      }
      const ux=(g.fromRight ? 1 : -1)*Math.cos(.23), uy=Math.sin(.23);
      // Solve |root-fold| + |fold-tip| = length along the lower span.
      const lower=Math.max(0,length*length-d*d)/(2*Math.max(.001,length-dx*ux-dy*uy));
      const x=root.x+lower*ux, y=root.y+lower*uy, upper=length-lower;
      g.crease=Math.round(upper/step);
      g.fold={x,y,s:upper,back:(x-tip.x)*ux+(y-tip.y)*uy>0};
      for (let i=1;i<last;i++) {
        const p=strip[i], s=i*step;
        if (s<upper) {
          p.x=mix(tip.x,x,s/upper); p.y=mix(tip.y,y,s/upper);
        } else {
          p.x=root.x+(length-s)*ux; p.y=root.y+(length-s)*uy;
        }
        if (g.p===1 && i===g.crease) { p.x=x; p.y=y; }
      }
      for (const p of strip) {
        p.lastX=p.x; p.lastY=p.y; p.vx=p.vy=0;
      }
    }
    function stripStep(dt) {
      const strip=g.rope, grip=strip.includes(hand) ? hand : null;
      const step=524/(strip.length-1);
      if (grip) bounds(grip,281,165,0);
      const dx=grip ? grip.x-grip.lastX : 0, dy=grip ? grip.y-grip.lastY : 0;
      if (grip ? !(dx || dy) : !strip.some(p=>Math.abs(p.vx)+Math.abs(p.vy)>2)) return;
      for (const p of strip) {
        if (p===grip) continue;
        if (grip) {
          p.x+=dx*.81; p.y+=dy*.81;
          p.vx=p.vy=0;
        } else move(p,dt,7.5);
      }
      // Flat panels can hinge at the crease or buckle under the grip.
      // Corrections stay in position space: no stored spring energy to
      // shake the foil or straighten a crease when the fingers let go.
      for (let pass=0;pass<8;pass++) {
        for (const span of [2,1]) for (let j=span;j<strip.length;j++) {
          const i=pass%2 ? strip.length-1-j+span : j;
          const a=strip[i-span], b=strip[i], d=distance(a,b);
          const hinge=i-1===g.crease;
          const rest=span===1 ? step : (i-1)%3 ? step*1.995 : step*1.72;
          if (d<.001 || (span===2 && (hinge || d>=rest))) continue;
          const f=(1-rest/d)*(a===grip || b===grip ? 1 : .5);
          const x=(b.x-a.x)*f, y=(b.y-a.y)*f;
          if (a!==grip) { a.x+=x; a.y+=y; }
          if (b!==grip) { b.x-=x; b.y-=y; }
        }
        for (const p of strip) bounds(p,281,165,0);
      }
      for (const p of strip) {
        p.lastX=p.x; p.lastY=p.y;
      }
    }
    function simulate(dt,time) {
      if (target>g.p && !g.drag) {
        const left=target-g.p, speed=Math.min(1,Math.sqrt(3*left/press));
        stroke(Math.min(left,press*speed*dt/.18));
      }
      if (id==='cookie' && g.drag && !g.ready) progress(g.p+dt/.98);
      if (Math.abs(spin)>6 && !g.drag) {
        twist(spin*dt/distanceForOpen);
        spin*=Math.exp(-dt*7);
      }
      if (id==='foil') {
        for (const dent of g.dents) {
          const pressing = dent===g.drag?.dent && g.drag.travel<9;
          spring(dent,dent.depth+(pressing ? .45 : 0),1040,24,dt);
        }
      } else if (id==='booster') {
        // Consecutive folds buckle from the bottom, with a little springback
        // each time a ridge seats or the player pulls the packet straight.
        if (!g.burst) g.folds.forEach((fold,i) => spring(fold,unit(g.p*9-i),1250-45*i,24,dt));
      } else if (id==='plastic') {
        for (const end of g.ends) {
          if (end===g.drag?.end) continue;
          end.vx-=end.x*dt*260; end.vy-=end.y*dt*310;
          move(end,dt,7);
        }
      } else if (id==='envelope' && !hand) {
        const b = g.wax;
        if (g.thrown) {
          b.vy+=dt*1080;
          move(b,dt,.5);
        } else if (g.returning) {
          b.vx-=b.x*dt*250; b.vy-=(b.y-28)*dt*250;
          move(b,dt,9);
          b.angle*=Math.exp(-dt*14);
          g.p=Math.min(.97,Math.hypot(b.x,b.y-28)/100);
          if (g.p<.07 || b.x*b.vx+(b.y-28)*b.vy>0) {
            const speed=Math.hypot(b.vx,b.vy);
            Object.assign(b,body(0,28,28));
            g.p=g.step=0;
            g.returning=false; g.splat=time;
            feedback('splat',1,.23+.77*unit(speed/900));
          }
        }
      } else if (id==='gift') {
        const anchor=g.ready ? null : g.rope[0];
        if (anchor) { anchor.x=6; anchor.y=-68; }
        stringStep(g.rope,dt,hand,anchor,7+g.p*7,165,158);
        if (g.ready) {
          if (hand!==g.lid) move(g.lid,dt,3.1);
          contact(hullBounds(g.lid),g.lid);
        }
      } else if (id==='starter') {
        if (g.ready && !reduced.matches) stripStep(dt);
      } else if (id==='cookie' && g.ready) {
        g.snap=mix(g.snap,1,1-Math.exp(-dt*14));
        const b=g.paper;
        if (hand!==b) {
          b.vx-=b.x*dt*154; b.vy-=(b.y-18)*dt*154;
          b.spin-=b.angle*dt*133;
          move(b,dt,6.3);
        }
        b.angle=limit(b.angle,.7);
        const c=Math.cos(b.angle), s=Math.abs(Math.sin(b.angle));
        b.x=limit(b.x,189-110*c-24*s);
        b.y=limit(b.y,151-24*c-110*s);
      }
      if (g.burst && !reduced.matches) {
        g.burst=unit(g.burst+dt/opening.seconds);
        while (g.shots[g.parts.length]?.exit<=g.burst) g.parts.push(g.shots[g.parts.length]);
        pieces(dt);
      } else if (id==='blob' || id==='gumball' || (id==='egg' || id==='cookie') && g.ready) pieces(dt);
    }
    g.tick = time => {
      if (initialMotion && reduced.matches) { g.end(); return; }
      // Bound substeps even on a slow phone or when returning from another tab.
      if (!reduced.matches && (g.drag || last<until || (g.burst && g.burst<1))) {
        remainder+=Math.max(0,Math.min(64,time-last))*.12;
        while (remainder>=1) {
          if (lab) lab.step(1/120);
          else simulate(1/120,time);
          remainder--;
        }
        if (!lab) soundMotion(time);
      }
      last=time;
      if (g.burst && g.burst<opening.empty) {
        // Keep the button responsive during the pop. Start the idle grace
        // period only once the last ubu can actually be caught.
        if (g.parts.length<count) idle=time;
        paint();
        return;
      }
      if (g.revealAfterPop) { g.end(); return; }
      const countdown=g.ready && fidget?.getAttribute('aria-checked')!=='true' && !g.drag && g.extra==null && !held && !switching;
      if (countdown && time-idle>=900) { g.end(); return; }
      if (countdown || !reduced.matches && (g.drag || time<until || (g.burst && g.burst<1))) paint();
    };

    function stopHold() {
      clearTimeout(repeat); held=false; idle=performance.now(); paint();
    }
    g.end = (notify=true) => {
      if (!g.action) return;
      g.action=null;
      stopHold(); abort.abort();
      if (g.drag && surface.hasPointerCapture(g.drag.id)) surface.releasePointerCapture(g.drag.id);
      if (g.extra!=null && surface.hasPointerCapture(g.extra)) surface.releasePointerCapture(g.extra);
      g.drag=null;
      done();
      if (notify) onAction?.();
    };
    if (lab) lab.connect({g,ready,feedback,idle:stopHold,position,surface,options,update:()=>onAction?.()});
    surface.addEventListener('pointerdown',down,options);
    surface.addEventListener('pointermove',drag,options);
    for (const event of ['pointerup','pointercancel','lostpointercapture']) surface.addEventListener(event,release,options);
    if (key) {
      key.addEventListener('pointerdown',e => {
        if (e.button!==0 || !e.isPrimary || g.drag) return;
        key.setPointerCapture(e.pointerId);
        held=true; repeated=false; clickedReady=g.ready;
        if (!g.ready) repeat=setTimeout(function again() {
          if (g.ready) return;
          repeated=true; g.tap();
          if (g.action && !g.ready) repeat=setTimeout(again,200);
        },330);
      },options);
      for (const event of ['pointerup','pointercancel','lostpointercapture']) key.addEventListener(event,stopHold,options);
      // The click synthesized after a hold must never press the newly revealed key.
      key.addEventListener('click',e => {
        if (e.detail && (repeated || g.ready && !clickedReady)) e.stopImmediatePropagation();
      },{...options,capture:true});
    }
    if (fidget) {
      if (!storageUnavailable) {
        try { fidgetMode = localStorage.getItem(fidgetKey) === 'on'; } catch { storageUnavailable=true; }
      }
      fidget.setAttribute('aria-checked',fidgetMode);
      fidget.addEventListener('pointerdown',e => { switching=true; fidget.setPointerCapture(e.pointerId); },options);
      for (const event of ['pointerup','pointercancel','lostpointercapture']) fidget.addEventListener(event,() => {
        switching=false; idle=performance.now(); paint();
      },options);
      fidget.addEventListener('click',() => {
        fidgetMode = fidget.getAttribute('aria-checked')!=='true';
        fidget.setAttribute('aria-checked',fidgetMode);
        try { localStorage.setItem(fidgetKey,fidgetMode ? 'on' : 'off'); } catch { storageUnavailable=true; }
        idle=performance.now(); paint();
      },options);
    }
    window.addEventListener('blur',() => { switching=false; stopHold(); release(); spin=0; },options);
    paint();
    return g;
  }
  // Practice models use the same contact solver and string constraints.
  create.physics = {body,move,bounds,collide,stringStep,hullBounds,hullContact};
  create.packShots=packShots;
  globalThis.createPackToy = create;
})();
