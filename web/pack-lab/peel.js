'use strict';
const {body,move,pi,tau,cos,sin,len,clamp,mix,dist,nearest,list,polar,pos,seed,follow,grip,pull,fling,pile,constants}=require('./common.js');

const places=[[-42,-69],[42,-69],[-67,0],[67,0],[-42,69],[42,69],[0,0]];
function dealStickers(choice){
  const pool=[...constants.SUPERS.map(s=>s.key),'logo','puck',...createPackScene.art.looks];
  // Keep the print on a waiting offer, but reshuffle freely in practice.
  const sheet=choice && [...choice].reduce((n,ch)=>(31*n+ch.charCodeAt(0))>>>0,0);
  return places.map((_,i)=>pool.splice(Math.floor((choice?seed(sheet+i):Math.random())*pool.length),1)[0]);
}

function stickers(e,designs) {
  const tilt=-.052;
  const slots=places.map(([x,y])=>[x*cos(tilt)-y*sin(tilt),x*sin(tilt)+y*cos(tilt)]);
  // A tap or button peel should leave the remaining stickers accessible.
  const landings=[[-116,-103],[115,-103],[-136,0],[136,0],[-118,103],[118,103],[0,117]];
  const all=slots.map(([x,y],i)=>{
    const b=body(x,y,i===6?31:30);
    b.i=i;b.angle=sin(i*9)*.22;b.lift=0;return b;
  });
  let total=0;
  function pickUp(d,b){
    // Follow the stack upwards. Each pair must overlap by at least a
    // sixth of a sticker's diameter so grazing edges can slide apart.
    d.stack=[b];
    for(const s of all.slice(all.indexOf(b)+1)){
      if(s.taken && d.stack.some(p=>dist(p,s)<=(p.r+s.r)*5/6))d.stack.push(s);
    }
    d.loose=b.taken;
    grip(d,b);
    // Move the stack to the front in the same order. Limit the translation
    // of the whole group so hitting an edge can't squeeze a stack apart.
    d.left=d.top=-Infinity;d.right=d.bottom=Infinity;
    for(const s of d.stack){
      all.splice(all.indexOf(s),1);all.push(s);
      s.startX=s.x;s.startY=s.y;s.returning=false;s.riding=s!==b;
      d.left=Math.max(d.left,-137-s.x);d.right=Math.min(d.right,137-s.x);
      d.top=Math.max(d.top,-117-s.y);d.bottom=Math.min(d.bottom,117-s.y);
    }
  }
  function lift(d) {
    const b=d.b;
    b.lift=d.loose?1:clamp(d.travel/51);
    if(!b.taken && b.lift>=.94) {
      b.taken=true;
      if(++total>=4)e.ready();
    }
    b.dir=Math.atan2(d.y-d.sy,d.x-d.sx);
    const l=d.loose?1:clamp((d.travel-19)/30);
    const dx=clamp((d.x-d.sx)*l,d.left,d.right),dy=clamp((d.y-d.sy)*l,d.top,d.bottom);
    for(const s of d.stack){
      s.x=s.startX+dx;s.y=s.startY+dy;s.lift=b.lift;
    }
    e.sound('tear',b.x,.58,{progress:b.lift});
  }
  return {
    key(){
      const b=all.findLast(a=>!a.taken)||all[0];
      return [b.x,b.y,...landings[b.i]];
    },
    down(d) {
      const b=(d.key && all.findLast(b=>!b.taken)) || all.findLast(b=>dist(b,d)<b.r)||nearest(all,d);
      pickUp(d,b);
    },
    drag(d){lift(d);},
    up(d,vx,vy,tap,ok){
      const b=d.b;
      if(tap && !d.loose) {
        d.travel=54;d.x=landings[b.i][0]-d.ox;d.y=landings[b.i][1]-d.oy;lift(d);
      }
      if(!b.taken){
        for(const s of d.stack)s.returning=true;
        return;
      }
      if(d.stack.length===1)b.angle+=clamp(vx/5000,-.32,.32);
      for(const s of d.stack)s.spin=ok ? 1 : 0;
      e.sound('bump',b.x,.71);
    },
    step(dt){
      for(const b of all)if(!e.pointer?.stack.includes(b)){
        b.lift=Math.max(0,b.lift-dt*6);
        if(b.returning){
          const f=b.lift?Math.exp(-dt*32):0;
          b.x=mix(b.startX,b.x,f);b.y=mix(b.startY,b.y,f);
          if(!b.lift)b.returning=false;
        }
      }
    },
    anchors:()=>all.map(pos),
    draw({c,at,box,grad,oval,piece,finish,dye,decal,badge,dotPrint,logo,puck,looks}){
      at(0,0,tilt,()=>{
        box(-106,-123,212,251,10,'#b3b6c9');
        box(-107,-127,214,251,10,grad(-90,-120,100,132,'#fff6f1','#d5dbfe','#f9ecff'),'#fff',2);
        dye(0,-2,109,127,.26);
        c.save();c.clip();dotPrint(-107,-127,214,251,5);c.restore();
        c.setLineDash([3,4]);box(-99,-119,198,235,7,null,'#9da3c4',1.5);c.setLineDash([]);
        box(-19,-122,38,8,4,'#4f4c5a');
      });
      for(const [x,y] of slots)oval(x,y,29,29,'#b7bad033','#9095bc4d',1.2);
      for(const b of all)piece(b,()=>{
        // Only the bottom sticker curls away from the backing.
        c.rotate(-b.angle);c.translate(0,-b.lift*7);c.rotate(b.angle);
        const color=e.colors[b.i%5],r=42;
        const fold=b.riding?r:r*(1-.82*sin(b.lift*pi));
        oval(2+b.lift*6,3+b.lift*7,r+1,r+1,'#0d10364c');
        c.save();
        c.rotate(b.dir||0);c.beginPath();c.rect(-fold,-55,113,110);c.clip();c.rotate(-(b.dir||0));
        oval(0,0,r,r,'#fff');oval(0,0,r-5,r-5,color,'#28203e',2);
        const design=designs[b.i];
        if(looks.includes(design)){
          badge(0,0,36,color,!b.riding && b.lift>.45?'hit':design);
        }else{
          c.save();c.clip();dotPrint(-38,-38,76,76,6);
          if(design==='logo'){
            c.rotate(-.16);box(-40,-15,80,30,0,'#15162b');logo(0,0,65);
          }else if(design==='puck'){
            at(0,-2,-.15,puck,1.2);
          }else decal(design,0,0,71);
          c.restore();
        }
        oval(0,0,r,r,grad(-37,-41,20,34,'#ffffff94','#ffffff00','#ffffff00','#110f282a'));
        c.restore();
        at(0,0,b.dir||0,()=>{
          const v=Math.sqrt(r*r-fold*fold);
          c.beginPath();c.moveTo(-fold,-v);c.quadraticCurveTo(r-fold*1.6,0,-fold,v);c.closePath();
          finish(grad(-fold,0,r-1.96*fold,0,'#aaa9c0','#fffef0','#dee4ff'),'#fff',1);
        });
      },b.r/42*(1+b.lift*.09));
    }
  };
}

function orange(e) {
  const half=pi/e.colors.length;
  const fruit=e.colors.map((color,i)=>{
    const a=i*2*half-pi/2;
    const b=body(...polar(a,50),36);
    b.a=a; b.color=color; b.z=0;b.joined=true;
    b.label=i===1;b.leaf=i===4;return b;
  });
  const skins=[];
  let peeled=0;
  function detach(b){
    if(b.bare)return;
    b.bare=true;
    if(++peeled===fruit.length)e.ready();
    const s=body(...polar(b.a,103),26);
    s.angle=b.a;s.strip=b;fling(s,cos(b.a)*313,sin(b.a)*313,2);
    s.life=1;skins.push(s);e.sound('wrap',b.x,.77);
  }
  return {
    key(){
      const b=fruit.find(b=>!b.bare)||fruit[0];
      return [...pos(b),...polar(b.a,146)];
    },
    down(d){
      const a=Math.atan2(d.y,d.x);
      const b=(d.key&&fruit.find(b=>!b.bare))||fruit.findLast(p=>!p.joined && dist(p,d)<p.r)||
        (len(d.x,d.y)>25 && fruit.find(p=>p.joined && cos(a-p.a)>=cos(half))) || nearest(fruit,d);
      if(b.bare){grip(d,b);b.joined=false;}
      else d.peel=b;
    },
    drag(d) {
      if(d.peel){
        const b=d.peel;b.z=clamp(d.travel/85);
        if(!b.bare)e.sound('tear',d.x,.6);
        if(b.z>=1)detach(b);
      }else pull(d,142,137);
    },
    up(d,vx,vy,tap){
      if(d.peel){
        if(tap || d.peel.z>.62)detach(d.peel);
      }else {
        if(len(d.b.x,d.b.y)<87 && !tap) {
          d.b.joined=true;e.sound('bump',d.b.x,.78);
        } else if(tap)fling(d.b,...polar(d.b.a,420),4);
        else fling(d.b,vx,vy,vx*.003);
      }
    },
    step(dt){
      for(const b of fruit){
        if(e.pointer?.peel!==b)b.z*=Math.exp(-dt*13);
        if(b.joined) {
          follow(b,...polar(b.a,50),220,18,dt);
          b.angle*=Math.exp(-dt*9);b.spin=0;
        }else if(b!==e.hand && len(b.x,b.y)<70 && len(b.vx,b.vy)<290)b.joined=true;
      }
      pile(e,fruit.filter(b=>!b.joined),e.hand,dt,3);
      for(const s of skins) {s.life=Math.max(0,s.life-dt*1.8);move(s,dt,2);}
    },
    anchors:()=>fruit.filter(b=>b.bare).map(pos),
    draw({c,oval,at,radial,grad,line,finish,piece,badge}) {
      function wedge(r) {
        c.beginPath(); c.moveTo(-49,0);
        c.arc(-50,0,r,-half,half);c.closePath();
      }
      function peel(r,{color,label,leaf,a}) {
        wedge(r);
        finish(radial(-50,-17,123,'#ffda3c','#ff9315','#ff7316','#d84b0d'),'#ffc72b',1);
        if(color)finish(radial(36,2,79,color+'de',color+'86',color+'00'));
        c.save();c.clip();
        for(let i=0;i<120;i++) {
          const a=(seed(i)-.5)*2*half,d=Math.sqrt(seed(i+60))*r;
          oval(cos(a)*d-50,sin(a)*d,.65+seed(i*2)*.73,.9,i%2?'#ffffa651':'#b2370e50');
        }
        // The produce sticker is attached to this strip of peel.
        if(label)at(r*.63-50,0,-.085,()=>{
          oval(1,2,25,20,'#75351577');
          oval(0,0,25,20,'#fff7cb','#643416',1);
          oval(0,0,22,17,'#20483c');
          badge(0,0,14,color,'wink');
        });
        c.restore();
        if(leaf)at(-50,0,-a,()=>{
          oval(-2,-1,8,8,'#496918');
          c.beginPath();c.moveTo(-5,1);c.quadraticCurveTo(-57,3,-57,-43);c.quadraticCurveTo(-11,-40,-5,1);
          finish(grad(-55,-42,-7,3,'#d3ed54','#319347','#145427'));
          line([[-52,-39],[-6,0]],'#b4d059',1.4);
        });
      }
      for(const b of fruit)piece(b,()=>{
        c.rotate(b.a);
        wedge(98);finish(radial(-50,0,108,'#fff4b8',b.color,b.color,'#ffa229'),'#fff0ac',4);
        for(let i=0;i<28;i++) {
          const a=(seed(i+31)-.5)*1.72*half,r=seed(i)*67+14;
          line([[cos(a)*r-50,sin(a)*r],[cos(a)*(r+13)-50,sin(a)*(r+13)]],'#ffffaa64',2);
        }
        if(!b.bare)at(b.z*78,0,b.z*.12,()=>{
          // The pale pith is the cut edge of this same moving strip.
          if(b.z>.01)at(-5*b.z,0,0,()=>{
            wedge(109);finish('#ffe5a0','#ffda76',1);
          });
          peel(111,b);
        },1-b.z*.57,1);
      });
      if(!peeled && !fruit.some(b=>b.z>.01))oval(0,0,110,110,radial(-45,-58,162,'#fffbc474','#fff28a00','#7a1e005e'));
      for(const s of skins)if(s.life)at(s.x,s.y,s.angle,()=>{
        c.globalAlpha*=s.life;peel(97,s.strip);
      },.68);
    }
  };
}
module.exports={stickers,orange,dealStickers};
