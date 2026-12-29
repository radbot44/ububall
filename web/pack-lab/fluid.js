'use strict';
const {body,pi,tau,cos,sin,len,clamp,dist,nearest,list,polar,pos,seed,follow,grip,pull,fling,pile}=require('./common.js');

function glass(t,x,y,r,hue,shine=1) {
  const {c,oval,radial,at,finish,grad}=t;
  const tint=(angle,a)=>'hsla('+(hue+angle)+',92%,72%,'+a+')';
  const rim=grad(x-r,y-r,x+r,y+r,'#fff',tint(0,.8),tint(97,.88),tint(184,1),'#fff');
  oval(x,y,r,r,radial(x,y,r,'#cdebff09',tint(0,.09),tint(45,.15),tint(93,.46*shine)),rim,1.6);
  at(x,y,0,()=>{
    for(const [a,b,s,col,w] of [[3.42,4.96,.90,'#ffffffac',.035],[3.66,4.61,.81,'#ffffff62',.096],
      [.12,1.84,.94,tint(137,.88),.04],[.53,1.55,.86,tint(74,.69),.052],[1.55,2.67,.94,tint(204,.9),.025]]) {
      c.beginPath();c.arc(0,0,r*s,a,b);finish(null,col,r*w);
    }
    at(-r*.52,-r*.61,-.6,()=>oval(0,0,r*.18,r*.063,'#fff'));
    oval(-r*.28,-r*.75,r*.046,r*.046,'#fff');
    oval(r*.64,r*.52,r*.07,r*.035,'#ffffffaa');
  });
}

function bubbles(e) {
  let serial=0,bursts=0;
  function bubble(x,y,r) {
    const b=body(x,y,r);b.color=e.colors[serial%5];b.hue=serial++*64+178;b.wobble=0;b.phase=0;return b;
  }
  // Five soapy faces, with small clear bubbles in the gaps. Only the
  // original five carry a face when the film splits into smaller drops.
  const parts=[bubble(0,0,53),...list(4,i=>bubble(...polar(i*pi/2-.48,91),35+3*sin(i*5)))];
  for(const b of parts)b.face=true;
  for(let i=0;i<4;i++)parts.push(bubble(...polar(i*pi/2-.48+pi/4,95),19+3*sin(i*4)));
  const sparks=[];
  function action(b){
    b.wobble=.21;
    if(++bursts>=5)e.ready();
    e.sound('wrap',b.x,.84,{radius:b.r});
  }
  function split(b,a,pop) {
    const r=b.r;
    action(b);
    if(pop)sparks.push({x:b.x,y:b.y,r,t:0});
    if(pop && r<27 && parts.length>1){ parts.splice(parts.indexOf(b),1);return; }
    if(r<22 || parts.length>=32){
      if(pop)b.r=38;
      b.vy=-255;return;
    }
    b.r=Math.max(15,r*(pop ? .49 : .704));
    const u=bubble(b.x,b.y,b.r);
    fling(u,...polar(a+pi,236));fling(b,...polar(a,227));u.wobble=.19;
    parts.push(u);
  }
  return {
    key:()=>pos(parts.reduce((a,b)=>a.r>b.r?a:b)),
    down(d) {
      const b=parts.findLast(b=>dist(b,d)<b.r)||nearest(parts,d);
      grip(d,b);b.wobble=.13;
    },
    drag(d,dx,dy){
      pull(d,133,122);
      const b=d.b;
      if(!d.split && d.travel>Math.max(58,b.r*1.6) && len(d.vx,d.vy)>320){
        d.split=true;split(b,Math.atan2(dy,dx),false);
      }
      b.wobble=clamp(len(d.vx,d.vy)/4500,.03,.26);
    },
    up(d,vx,vy,tap,ok) {
      const b=d.b;
      if(tap){split(b,bursts*2.4,true);return;}
      const target=parts.find(p=>p!==b && dist(b,p)<(p.r+b.r)*.78);
      if(ok && target) {
        if(!b.face && target.face){b.face=true;b.color=target.color;}
        b.r=Math.min(87,len(b.r,target.r));parts.splice(parts.indexOf(target),1);action(b);
      }
      fling(b,vx,vy);
    },
    step(dt){
      for(const b of parts){
        b.phase+=dt*19;b.wobble*=Math.exp(-dt*4.2);
        b.previousX=b.vx;b.previousY=b.vy;
      }
      // Keep the held bubble out of the solver so it can envelop a neighbour.
      pile(e,parts.filter(b=>b!==e.hand),null,dt,2.25,.78,154,146,3);
      for(const b of parts){
        const dx=b.vx-b.previousX,dy=b.vy-b.previousY;
        if(len(dx,dy)>45){
          b.wobble=clamp(len(dx,dy)/3700,.04,.25);
          b.phase=-pi/2; b.axis=Math.atan2(dy,dx);
        }
      }
      for(const b of sparks)b.t+=dt*3;
      while(sparks[0]?.t>1)sparks.shift();
    },
    anchors:()=>parts.map(pos),
    draw(t){
      for(const b of e.hand?[...parts.filter(p=>p!==e.hand),e.hand]:parts) {
        const wobble=sin(b.phase)*b.wobble;
        t.piece(b,()=>{
          const a=b.axis||0;
          t.c.rotate(a);
          t.c.scale(1+wobble,1-wobble);
          t.c.rotate(-a);
          glass(t,0,0,b.r,b.hue+e.time*21);
          t.oval(0,0,b.r*.95,b.r*.95,b.color+'33',b.color,1.5);
          if(b.face && b.r>27) {
            // Two little bubbles form the eyes, deforming with the film.
            for(const side of [-1,1])glass(t,b.r*.3*side,-b.r*.17,b.r*.328,b.hue+81*side);
            t.box(-b.r*.36,b.r*.24,b.r*.72,b.r*.23,1,'#ff86b885','#fff9',.9);
          }
        });
      }
      for(const b of sparks)for(let i=0;i<18;i++){
        const [x,y]=polar(i*2.4,b.r*(1+b.t*.9));
        t.oval(x+b.x,y+b.y,3*(1-b.t),3*(1-b.t),e.colors[i%5]);
      }
    }
  };
}

function vacuum(e) {
  // Five colored skaters above and below the label. The other pockets
  // are clear air, so the two lower skaters can sit together in the middle.
  const pockets=[[-68,-59,31],[0,-59,31],[68,-59,31],[-36,59,33],[36,59,33],
    [-67,1,28],[0,0,34],[67,1,28],[-92,63,19],[92,63,19]]
    .map(([x,y,r],i)=>Object.assign(body(x,y,r),{color:e.colors[i]}));
  let air=0,inflate=0,speed=0;
  return {
    key:()=>[-103,-94,105,-110],
    down(d) {
      if(e.open)grip(d,nearest(pockets,d));
      else d.start=air;
    },
    drag(d,dx,dy){
      if(!d.b){
        air=clamp(d.start+d.travel/165);
        e.sound('tear',d.x,.6);
        if(air>.96)e.ready();
      }else{
        pull(d,95,83);e.sound('slide',d.x,.57);
      }
    },
    up(d,vx,vy,tap){
      if(d.b) {
        fling(d.b,vx,vy);d.b.spin=6;e.sound('bump',d.x,.66);
      }
    },
    step(dt){
      speed+=((air-inflate)*154-speed*12)*dt;
      inflate+=speed*dt;
      if(!air)return;
      for(const b of pockets) {
        if(b===e.hand)continue;
        b.vx-=b.x*dt*1.8;b.vy-=b.y*dt*1.8;
        b.angle*=Math.exp(-dt*3);
      }
      pile(e,pockets,e.hand,dt,5.1,.53,117,99,3);
    },
    anchors:()=>pockets.map(pos),
    draw(t) {
      const {c,grad,radial,box,line,oval,at,logo,poly,looks,dye}=t;
      box(-121,-109,242,221,21,grad(-110,-90,101,78,'#befbfc','#5cd7e7','#178ab1','#83dded'),'#ecfeff',2);
      box(-112,-97,224,194,20,grad(-100,-75,111,69,'#044e70','#22b7c0','#006188'));
      dye(0,0,114,99,.5);
      c.save();c.clip();
      for(const [i,b] of pockets.entries()) {
        const held=e.hand===b;
        const sx=1+clamp(b.vx/2900,-.21,.21)+.13*sin(b.angle*7);
        const r=b.r*(.79+.22*clamp(inflate));
        at(b.x,b.y,0,()=>{
          if(!b.color){
            oval(0,0,r,r,radial(-r*.28,-r*.36,r*1.41,'#ecffff50','#bdfbff09','#02577d56','#d7ffffb5'),'#e6ffff9d',1.3);
            c.beginPath();c.arc(0,0,r*.8,3.58,4.94);t.finish(null,'#fff9',2.4);
            oval(r*.47,r*.53,r*.17,r*.076,'#fffc');
            return;
          }
          oval(0,4,r,r,'#082a543d');
          oval(0,0,r,r,radial(-r*.32,-r*.4,r*1.48,'#fff',b.color,b.color,'#1d3c56'),'#d2ffffac',1.5);
          if(held)oval(0,0,r*.73,r*.73,grad(0,-22,0,22,'#071630cd',b.color),'#e5ffff76',1.5);
          t.candy(r*.86,b.color,held?'hit':looks[i]);
          oval(-r*.28,-r*.59,r*.32,r*.095,'#fff8');
        },Math.min(sx,(111-Math.abs(b.x))/r),Math.min(1/sx,(96-Math.abs(b.y))/r));
      }
      c.restore();
      for(let j=0;j<32;j++){
        const a=tau*j/32;
        line([[cos(a)*116,sin(a)*102],[cos(a)*(111-18*seed(j)),sin(a)*76]],'#e6fff95c',.8+seed(j)*2);
      }
      const h=102+clamp(inflate)*10;
      box(-121,-h,242,2*h,16,grad(-137,-83,103,115,'#eefbff99','#ffffff00','#ffffff45','#ffffff00','#ffffff88'),'#e5ffffb0',2);
      const seal=[[-110,-100],[-106,-102-air*24],[-100+201*air,-102-air*17],[110,-100]];
      poly(seal,grad(0,-126,0,-100,'#c4faffdb','#78deef90','#e5ffff32'));
      for(let i=0;i<3;i++) {
        line([[-110,101+i*3],[110,101+i*3]],'#fbffffa0',1.5);
        at(0,i*3,0,()=>line(seal,'#eaffffda',2));
      }
      c.save();c.globalAlpha*=1-clamp(inflate*2);
      box(-75,-31,150,65,13,'#162849');logo(0,2,128);c.restore();
    }
  };
}

// A local density field joins neighbouring droplets. Normals from its
// gradient catch a pair of strip lights along the moving meniscus.
function liquidSurface(size) {
  const layer=document.createElement('canvas');layer.width=layer.height=size;
  const c=layer.getContext('2d'), image=c.createImageData(size,size);
  const field=new Float32Array(size*size), scale=size/266;
  function drop(x,y,r) {
    const a=(x+133)*scale,b=(y+133)*scale,d=r*scale*1.7,inv=1/(d*d);
    const x1=Math.max(0,Math.floor(a-d)),x2=Math.min(size,Math.ceil(a+d));
    const y1=Math.max(0,Math.floor(b-d)),y2=Math.min(size,Math.ceil(b+d));
    for(let j=y1;j<y2;j++){
      const v=(j-b)**2*inv;
      for(let i=x1;i<x2;i++){
        const u=1-v-(i-a)**2*inv;
        if(u>0)field[j*size+i]+=u*u*u;
      }
    }
  }
  function paint(charge){
    const out=image.data;
    for(let k=size+1;k<field.length-size-1;k++) {
      const f=field[k],i=k*4;
      if(f<.23){out[i+3]=0;continue;}
      const x=(field[k-1]-field[k+1])*8*scale;
      const y=(field[k-size]-field[k+size])*8*scale;
      const z=1/Math.sqrt(.16+x*x+y*y);
      const light=Math.max(0,(-.39*x-.76*y+.21)*z);
      const spec=light**13;
      const rim=Math.max(0,(x*.8+y*.6)*z)**6;
      const edge=clamp(1-(f-.24)*3);
      const blue=charge*9*edge;
      out[i]=8+light*24+spec*214+rim*61+edge*23;
      out[i+1]=9+light*25+spec*226+rim*40+edge*39+blue;
      out[i+2]=21+light*48+spec*204+rim*135+edge*78+blue;
      out[i+3]=clamp((f-.23)*21)*255;
    }
    c.putImageData(image,0,0);return layer;
  }
  return {drop,paint,clear(){field.fill(0);}};
}
function ferro(e) {
  const drops=list(22,i=>body(...polar(i*2.4,Math.sqrt(i)*14),14+seed(i)*10));
  const seals=e.colors.map((color,i)=>{
    // A dark ubu still needs a legible arrow against the latch.
    const rgb=parseInt(color.slice(1),16);
    const light=.299*(rgb>>16)+.587*((rgb>>8)&255)+.114*(rgb&255);
    return {color,base:light<110?'#e4e8ff':'#18152e',a:i*tau/5-pi/2,free:false,t:0};
  });
  let liquid,lid=0;
  const magnet=()=>e.pointer || {x:0,y:0};
  function unlock(d){
    for(const b of seals){
      const [x,y]=polar(b.a,87);
      if(!b.free && len(x-d.x,y-d.y)<45) {
        b.free=true;
        e.sound('bump',x,.75,{radius:22});
        if(seals.every(s=>s.free))e.ready();
      }
    }
  }
  return {
    key(){
      const next=seals.find(s=>!s.free);
      return [...polar(next.a,89),0,0];
    },
    down(d){unlock(d);},
    drag(d,dx,dy) {
      const n=Math.ceil(len(dx,dy)/25);
      for(let i=n-1;i>=0;i--)unlock({x:d.x-dx*i/n,y:d.y-dy*i/n});
      e.sound('slide',d.x,clamp(len(d.vx,d.vy)/1200));
    },
    step(dt) {
      if(e.open)lid=clamp(lid+dt*2.5);
      for(const b of seals)if(b.free)b.t=clamp(b.t+dt*4.8);
      const p=magnet(),radius=len(p.x,p.y),s=87/Math.max(87,radius);
      const x=p.x*s,y=p.y*s;
      for(let i=0;i<drops.length;i++){
        const b=drops[i], r=len(b.x-x,b.y-y);
        if(e.pointer && (r<93 || i<6)){
          const a=i*2.4+e.time*.6, q=7+6*Math.sqrt(i);
          follow(b,x+cos(a)*q,y+sin(a)*q,159+e.charge()*9,11,dt);
        }else {
          const [u,v]=polar(i*2.4,Math.sqrt(i)*14);
          follow(b,u,v,e.pointer?1.9:13,4.65,dt);
        }
        if(len(b.x,b.y)>110) {
          const k=110/len(b.x,b.y); b.x*=k;b.y*=k;
        }
      }
      for(let i=0;i<drops.length;i++)for(let j=0;j<i;j++){
        const a=drops[i],b=drops[j],d=dist(a,b);
        if(d>.1 && d<22) {
          const k=(22-d)*.32/d,dx=(a.x-b.x)*k,dy=(a.y-b.y)*k;
          a.x+=dx;a.y+=dy;b.x-=dx;b.y-=dy;
        }
      }
    },
    anchors:()=>seals.map(b=>polar(b.a,86+18*b.t)),
    draw(t){
      const {c,oval,radial,grad,at,box,token,line,press,dye}=t;
      liquid ||= liquidSurface(c.canvas.width<300?152:358);
      const power=e.charge();
      const chrome=grad(-100,-110,100,115,'#636a91','#f6fcff','#616c8b','#b3c0e5','#34364a');
      oval(0,0,131,131,chrome,'#302d4b',2);
      oval(0,0,125,125,'#1a1432');
      oval(0,0,116,116,radial(-41,-49,165,'#fff3f3','#decaff','#9a86e4','#6658aa'),'#dedfff',2);
      dye(0,0,118,118,.74);
      c.save();c.clip();
      for(const b of seals){
        const [x,y]=polar(b.a,83);
        oval(x,y,29,29,'#2a2347',b.color,2.3);
        token(seals.indexOf(b),x,y,26);
      }
      liquid.clear();
      for(let i=0;i<drops.length;i++){
        const b=drops[i]; liquid.drop(b.x,b.y,b.r);
        const a=Math.atan2(b.y,b.x)+.15*sin(e.time*4+i);
        const n=(e.pointer ? 11 : 7)+power;
        for(let j=1;j<=n;j++){
          const r=b.r*.66+j*2.54;
          liquid.drop(b.x+r*cos(a),b.y+r*sin(a),b.r*.39*(1-j/n)+1.62);
          if(power>2 && j>n/2){
            const fork=a+.5*(j/n-.5);
            liquid.drop(b.x+r*cos(fork),b.y+r*sin(fork),4.25-2*j/n);
          }
        }
      }
      c.drawImage(liquid.paint(power),-133,-133,266,266);c.restore();
      // Five sliding magnetic latches. Each retains a window over an ubu.
      // The glass halves separate once all five latches have retracted.
      if(lid<1)for(const side of [-1,1])at(side*lid*134,-19*lid,side*lid*.22,()=>{
        c.globalAlpha*=1-lid*lid;
        c.beginPath();c.rect(side<0?-136:0,-136,136,272);c.clip();
        glass(t,0,0,117,205,.39);
        line([[0,-115],[0,115]],'#f5f5ff77',1);
        // The two halves of the metal clasp part with the glass.
        oval(0,0,36,36,'#110f27ec',chrome,3);
        oval(0,0,31,31,null,side<0?'#689cfc':'#ff6969',2);
        press(0,0,32,'#fff','#120e2d',grad(-9,-23,7,18,'#7880a7','#fff','#949bbc'));
        line([[0,-34],[0,34]],'#08091d',1.4);
      });
      for(const b of seals)if(b.t<1)at(0,0,b.a,()=>{
        // Retract into the bezel instead of leaving a ghost outside it.
        const x=87+b.t*38;
        c.beginPath();c.arc(0,0,130,0,tau);c.clip();
        c.globalAlpha*=1-b.t*b.t;
        box(x-16,-15,54-32*b.t,30,9,grad(0,-15,0,15,'#dce3ff','#616584','#27223d'),'#201a34',2);
        oval(x,0,16,16,b.base,b.color,3);
        at(x,0,pi*b.t,()=>{
          line([[3,-6],[-4,0],[3,6]],b.color,3);
        });
      });
      if(e.pointer)at(e.pointer.x,e.pointer.y,Math.atan2(e.pointer.y,e.pointer.x)-pi/2,()=>{
        // Blue and red pole shoes follow the point that pulls the liquid.
        for(const s of [-1,1]){
          line([[s*11,-11],[s*11,7],[s*6,12],[0,12]],'#0d0e23',10);
          line([[s*11,-9],[s*11,7],[s*6,12],[0,12]],s<0?'#518bfe':'#ef474e',7);
          box(s*11-3.5,-14,7,6,1,'#effaff');
        }
      });
    }
  };
}
module.exports={ferro,bubbles,vacuum};
