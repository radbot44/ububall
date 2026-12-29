'use strict';
// The same top-down surface and board contacts used by the game. The wrapper
// owns the five discs, never a live match, its players or its turn clock.
const {STANDARD_SHOWN:rink,drawRinkSurface,themeColors}=require('../ububall-rink.js');
const {constants,body,move,bounds,collide,pi,tau,cos,sin,len,clamp,mix,dist,nearest,seed,grip,fling}=require('./common.js');
const {walls}=require('../../shared/physics/collide.js')(constants);

module.exports=function pucks(e) {
  const frozen=e.colors.map((color,i)=>Object.assign(constants.makeBall(),body((i-2)*31,(2-i)*25,31),
    {radius:31,color,i,size:1.95}));
  const loose=[],theme=themeColors();
  const logo=document.querySelector('header img');
  let cooldown=0,zoom=0,scale=1,rotation=0;
  const project=(x,y)=>[(x*cos(rotation)-y*sin(rotation))*scale,(x*sin(rotation)+y*cos(rotation))*scale];
  function world(x,y){
    return {x:(x*cos(rotation)+y*sin(rotation))/scale,y:(y*cos(rotation)-x*sin(rotation))/scale};
  }
  function detach(b,vx,vy) {
    frozen.splice(frozen.indexOf(b),1);
    fling(b,vx,vy,(vx-vy)*.007);
    loose.push(b);
    cooldown=.15;
    e.sound('wrap',b.x,.85);
    if(!frozen.length)e.ready();
  }
  function knock(b,speed,material) {
    if(speed>55)e.sound('bump',project(b.x,b.y)[0],speed/870,{surface:material});
  }
  function contain(b) {
    if(!e.open) {
      knock(b,bounds(b,158,143,.87),'ice');
      return;
    }
    b.x+=rink.cx;b.y+=rink.cy;b.omega=b.spin;
    walls(b,(disc,v,material)=>knock({x:disc.x-rink.cx,y:disc.y-rink.cy},v,material));
    b.x-=rink.cx;b.y-=rink.cy;b.spin=b.omega;
  }
  function camera(c) {
    // Fit the board between title and controls, rotating toward the long
    // dimension on phones. All grabs use the inverse of this exact transform.
    const toy=c.canvas.parentElement;
    // In the Mint the parent is a pack card. Use the stage's free space
    // around centre ice instead, leaving the low layout's side keys clear.
    const frame=ububallMint.frame, low=frame?.shape==='low';
    const u=(frame?300:320)/Math.max(1,toy.clientWidth);
    const width=frame ? frame.w-2*(frame.edge+(low?frame.key.w:0)) : toy.parentElement.clientWidth;
    const height=frame ? 2*Math.min(frame.cy-frame.top,frame.floor-frame.cy-(low?0:frame.key.h+50*frame.u)) : toy.parentElement.clientHeight;
    const w=clamp(width*u-8,1,615), h=clamp(height*u-8,1,frame?.shape==='tall'?900:516);
    const tall=h>w*1.07;
    const fit=Math.min((tall?h:w)/rink.frame.w,(tall?w:h)/rink.frame.h);
    const t=zoom*zoom*(3-2*zoom);
    scale=mix(1,fit,t);
    rotation=tall ? -pi*t/2 : 0;
  }
  return {
    // The fifth puck may come free on the very last simulated step.
    // Reduced motion has no following frames to finish the camera move.
    settle(){if(e.open)zoom=1;},
    key(){
      const b=frozen.at(-1)||loose[0],a=frozen.length*2.43;
      return [b.x,b.y,b.x+68*cos(a),b.y+64*sin(a),1010*cos(a),1010*sin(a)];
    },
    down(d){
      const pt=world(d.x,d.y), b=nearest(loose,pt);
      const top=frozen.findLast(p=>dist(p,pt)<p.r*p.size);
      const chosen=d.key ? frozen.at(-1) : top || (b && dist(pt,b)<48 ? b : frozen.at(-1));
      grip(d,chosen||b);
      d.ox=d.b.x-pt.x;d.oy=d.b.y-pt.y;
      d.icy=frozen.includes(d.b);
    },
    drag(d){
      const b=d.b,pt=world(d.x,d.y),v=world(d.vx,d.vy);
      b.x=pt.x+d.ox;b.y=pt.y+d.oy;b.vx=v.x;b.vy=v.y;
      contain(b);
    },
    up(d,vx,vy,tap){
      const delta=world(d.x-d.sx,d.y-d.sy);
      const a=tap ? d.b.i*2.37+.3 : Math.atan2(delta.y,delta.x);
      const speed=tap ? 655 : Math.max(d.icy?350:0,len(vx,vy)/scale);
      if(d.icy)detach(d.b,cos(a)*speed,sin(a)*speed);
      else fling(d.b,cos(a)*speed,sin(a)*speed,clamp(speed*.007,0,10));
    },
    step(dt){
      cooldown-=dt;
      if(e.open && !e.hand)zoom=clamp(zoom+dt/.64);
      for(const b of loose){
        b.size=mix(b.size,1,1-Math.exp(-dt*15));
        if(b!==e.hand)move(b,dt,.98);
        else {b.vx*=Math.exp(-dt*14);b.vy*=Math.exp(-dt*14);}
      }
      for(let pass=0;pass<2;pass++) for(let i=0;i<loose.length;i++) {
        const a=loose[i];
        for(let j=0;j<i;j++) knock(a,collide(a,loose[j],e.hand,.94),'puck');
        contain(a);
      }
      const top=frozen.at(-1);
      if(top && !frozen.includes(e.hand) && cooldown<=0)for(const b of loose) {
        if(dist(top,b)<65 && len(b.vx,b.vy)>215 && b!==e.hand){
          detach(top,b.vx*.83,b.vy*.83);b.vx*=-.59;b.vy*=-.59;break;
        }
      }
    },
    anchors:()=>[...loose,...frozen].map(b=>project(b.x,b.y)),
    draw({c,at,oval,line,finish,logo:stamp,piece,exit},time){
      if(e.open)camera(c);
      const power=e.open?e.charge():0;
      at(0,0,rotation,()=>{
        if(zoom>0) {
          c.save();c.translate(-rink.cx,-rink.cy);
          c.globalAlpha*=clamp(zoom*2.5)*(1-exit);
          drawRinkSurface(c,rink,theme,logo);c.restore();
        }
        const discs=[...loose,...frozen];
        if(e.hand)discs.push(discs.splice(discs.indexOf(e.hand),1)[0]);
        for(const b of discs)piece(b,()=>{
          oval(0,0,31,31,'#111520','#838896',.9);
          oval(0,0,28,28,b.color);
          oval(0,0,23,23,'#0a0d18c9','#10131b',1.5);
          stamp(0,0,41);
          if(power){
            // Short electric highlights keep the logo, color and board
            // markings visible when the discs are only a few pixels wide.
            const phase=time*(.001+power*.0004)+b.i*2.4;
            for(const a of [phase,phase+pi]){
              c.beginPath();c.arc(0,0,30,a,a+.46+power*.24);finish(null,'#378dff',4.6);
              c.beginPath();c.arc(0,0,30,a,a+.32+power*.14);finish(null,'#d8ffff',2.9);
            }
          }
          if(frozen.includes(b)){
            for(let j=0;j<8;j++){
              const a=seed(11*b.i+j)*tau;
              at(0,0,a,()=>line([[30,-2],[25,1],[27,3],[23,6]],'#c8f6ffaf',1.3));
            }
          }
        },b.size);
      },scale);
    }
  };
};
