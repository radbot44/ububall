'use strict';
const {body,pi,tau,cos,sin,len,clamp,dist,nearest,list,pos,seed,grip,pull,fling,pile}=require('./common.js');
const {move,hullBounds,hullContact}=createPackToy.physics;

// The chocolate squares and melting ice share the egg's polygon contacts.
function sizeSquare(b,r){
  b.r=r;b.extent=r*Math.SQRT2;
  for(let i=0;i<4;i++){
    b.hull[i].u=i===0||i===3?-r:r;
    b.hull[i].v=i<2?-r:r;
  }
}
function square(x,y,r,angle=0){
  const b=body(x,y,r);
  b.angle=angle;
  b.hull=list(4,()=>({}));
  sizeSquare(b,r);
  hullBounds(b);
  return b;
}

function ice(e) {
  const cubes=list(9,i=>Object.assign(square(i%3*67-67,Math.floor(i/3)*67-67,33),{melt:0,i}));
  const rings=[];
  let count=0,water=0;
  function chip(b,amt) {
    const change=Math.min(amt,1-b.melt);
    b.melt+=change;water+=change/9;
    if(b.melt===1){
      count++;
      fling(b,b.x*1.8+sin(b.i*3)*70,b.y*1.3,cos(b.i)*2);
      rings.push({x:b.x,y:b.y,t:0});
      e.sound('wrap',b.x,.84);
      if(count>=5)e.ready();
    }else e.sound('slide',b.x,.45);
  }
  function bump(v,b){
    if(v>70)e.sound('bump',b.x,clamp(v/880),{radius:b.r});
  }
  return {
    key:()=>pos(cubes.find(b=>b.melt<1)||cubes[0]),
    down(d){
      const b=nearest(cubes,d);
      if(b.melt===1)grip(d,b);
      else chip(b,1);
    },
    drag(d,dx,dy){
      const travel=len(dx,dy),n=Math.ceil(travel/15);
      for(let j=n-1;j>=0;j--){
        const p={x:d.x-dx*j/n,y:d.y-dy*j/n};
        if(d.b){
          const b=d.b;
          b.x=p.x+d.ox;b.y=p.y+d.oy;b.vx=d.vx;b.vy=d.vy;
          hullBounds(b);
          for(const a of cubes)if(a!==b && hullContact(b,a,b,bump) && a.melt<1)chip(a,1);
        }else{
          const a=nearest(cubes.filter(b=>b.melt<1),p);
          if(a && dist(a,p)<52)chip(a,travel/n/53);
        }
      }
    },
    up(d,vx,vy,tap){if(d.b)fling(d.b,vx,vy,tap?7:vx*.004);},
    step(dt) {
      const loose=cubes.filter(b=>b.melt===1);
      for(const b of loose){
        if(b!==e.hand)move(b,dt,1.84);
        else {b.vx*=Math.exp(-14*dt);b.vy*=Math.exp(-14*dt);}
        if(b.r>19)sizeSquare(b,Math.max(19,b.r-dt*3.5));
        bump(hullBounds(b),b);
        if(len(b.vx,b.vy)>116 && (!b.splash || e.time-b.splash>.079)) {
          b.splash=e.time;rings.push({x:b.x,y:b.y,t:0});
        }
      }
      for(let pass=0;pass<2;pass++)for(const b of loose){
        for(const a of cubes){
          if(a.melt<1){
            if(hullContact(b,a,b===e.hand?b:a,bump) && b===e.hand)chip(a,1);
          }else if(a.i<b.i)hullContact(b,a,e.hand,bump);
        }
        bump(hullBounds(b),b);
      }
      for(const r of rings)r.t+=dt;
      while(rings[0]?.t>1)rings.shift();
    },
    anchors:()=>cubes.map(pos),
    draw({c,oval,radial,grad,at,box,line,poly,dye,finish,piece,badge,looks}) {
      const u=clamp(water);
      if(u)oval(0,11,88+u*68,75+u*43,radial(-17,-26,163,'#89faff49','#20bbec66','#5dc9ff73'),'#b4fcffaf',2);
      for(const r of rings){
        c.save();c.globalAlpha*=1-r.t;oval(r.x,r.y,10+50*r.t,6+29*r.t,null,'#ccfaffae',1.5);c.restore();
      }
      function cube(b) {
        piece(b,()=>{
          const size=b.melt<1 ? 1 : b.r/34;
          at(0,0,0,()=>{
            box(-33,-29,66,67,9,grad(-33,0,33,34,'#3697e4','#a3ebfc','#2371c6'),'#b2e7ff',1);
            box(-33,-37,66,66,9,'#39beff');
            dye(67-(b.i%3)*67,63-Math.floor(b.i/3)*67,104,104,.88);
            // Five skaters suspended below the frozen surface.
            if(b.i%2===0){
              const slot=b.i/2;
              c.save();c.globalAlpha*=.78+.22*b.melt;
              badge(0,-3,21,e.colors[slot],b.melt<1?'hit':looks[slot],sin(b.i)*.42);
              c.restore();
            }
            box(-33,-37,66,66,9);
            finish(grad(-32,-32,31,27,'#f9ffffe8','#bcecff36','#0a77b920','#c4ffffba'),'#e4ffff',2);
            poly([[-27,-26],[25,-30],[0,0],[-24,20]],'#ffffff4a');
            poly([[29,21],[24,-26],[6,2],[-15,22]],'#125fe138');
            line([[-27,-4],[-27,-24],[-17,-30],[7,-30]],'#fff',3);
            for(let j=0;j<5;j++) {
              const i=j+b.i*43;
              oval(seed(i+4)*48-24,seed(i)*44-23,1+j*.44,1.3+j*.44,'#effffe61','#effffea8');
            }
          },size);
        });
      }
      for(const b of cubes)if(b.melt<1)cube(b);
      if(count===0){
        box(-104,-107,208,215,17,'#99e8ff44','#e8ffff',3);
        line([[-88,22],[28,-94],[62,-94],[-78,48]],'#ffffff68',7);
      }
      for(const b of cubes)if(b.melt===1)cube(b);
    }
  };
}

function chocolate(e) {
  const parts=list(12,i=>{
    const b=square(i%3*59-59,Math.floor(i/3)*59-88.5,28);
    b.fixed=true;b.u=b.x;b.v=b.y;return b;
  });
  let snaps=0;
  function kick(b){
    b.vx=b.x*1.45+cos(snaps*7)*49; b.vy=b.y*1.18; b.spin=sin(snaps*9)*1.8;
  }
  function snap(b){
    if(!b.fixed)return;
    b.fixed=false;snaps++;
    if(snaps>=5)e.ready();
    e.sound('wrap',b.x,.77,{radius:b.r});
  }
  function breakPiece(b) {
    if(b.r<8){b.vy=-263;b.spin=8;return;}
    const i=parts.indexOf(b), r=b.r*.5;
    const children=list(4,j=>{
      const x=j%2*2-1,y=j<2?-1:1;
      const dx=x*cos(b.angle)-y*sin(b.angle),dy=x*sin(b.angle)+y*cos(b.angle);
      const a=square(b.x+r*dx,b.y+r*dy,r,b.angle);
      a.u=b.u+r*x;a.v=b.v+r*y;fling(a,dx*113,dy*113,x*3);return a;
    });
    parts.splice(i,1,...children);
    e.sound('wrap',b.x,.69,{radius:r});
  }
  function bump(speed,a,b){
    if(speed>70)e.sound('bump',a.x,clamp(speed/850),{radius:b?Math.min(a.r,b.r):a.r});
  }
  function push(b){
    for(const a of parts)if(a!==b && !a.base && hullContact(b,a,b,bump))snap(a);
  }
  return {
    key:()=>pos(parts.find(b=>b.fixed)||parts[0]),
    down(d){
      const b=d.key ? parts.find(b=>b.fixed) : parts.findLast(a=>{
        const x=d.x-a.x,y=d.y-a.y,c=cos(a.angle),s=sin(a.angle);
        return Math.max(Math.abs(x*c+y*s),Math.abs(y*c-x*s))<=a.r+1;
      })||nearest(parts,d);
      d.fresh=b.fixed;
      snap(b);
      if(d.key){kick(b);return;}
      // Pulling a lower piece free also drops anything resting on it.
      for(const a of parts)if(a.base===b)a.base=null;
      b.base=null;
      parts.splice(parts.indexOf(b),1);parts.push(b);
      grip(d,b);
      d.since=e.time;
    },
    drag(d){
      const b=d.b;
      if(!b)return;
      const x=b.x,y=b.y,extent=b.r*(Math.abs(cos(b.angle))+Math.abs(sin(b.angle)));
      pull(d,177-extent,151-extent);
      if(d.lift)return;
      // Sweep between pointer events so even a fast swipe catches crumbs.
      const dx=b.x-x,dy=b.y-y,n=Math.ceil(len(dx,dy)/7);
      for(let i=1;i<=n;i++){
        b.x=x+dx*i/n;b.y=y+dy*i/n;
        push(b);
      }
    },
    up(d,vx,vy,tap,commit){
      const b=d.b;
      if(!b)return;
      if(tap && !d.lift){if(d.fresh)kick(b);else breakPiece(b);return;}
      if(commit && d.lift && len(vx,vy)<435){
        const target=nearest(parts.filter(a=>a!==b && !a.base),b);
        if(target && dist(target,b)<target.r*1.12){
          b.base=target;fling(b,0,0);e.sound('bump',b.x,.62);return;
        }
      }
      fling(b,vx,vy,vx*.003);
    },
    step(dt){
      const d=e.pointer,hand=e.hand;
      // Pause on a loose piece to pick it up for stacking. Normal drags
      // always stay on the surface, even before the reveal threshold.
      if(hand && !d.fresh && d.travel<5 && e.time-d.since>.45)d.lift=true;
      const active=[];
      for(const b of parts){
        if(b.base || b===hand && d.lift)continue;
        if(b===hand){b.vx*=Math.exp(-dt*16);b.vy*=Math.exp(-dt*16);}
        else if(!b.fixed)move(b,dt,3.6);
        bump(hullBounds(b),b);
        active.push(b);
      }
      active.sort((a,b)=>a.left-b.left);
      for(let pass=0;pass<2;pass++)for(let i=0;i<active.length;i++){
        const a=active[i];
        for(let j=i+1;j<active.length && active[j].left<=a.right;j++){
          const b=active[j];
          if(a.fixed && b.fixed || a.top>b.bottom || a.bottom<b.top)continue;
          const fixed=a.fixed?a:b.fixed?b:null;
          const moving=a.fixed?b:a;
          const release=fixed && ((hand && !d.lift) || len(moving.vx,moving.vy)>260);
          if(hullContact(a,b,release?hand:fixed||hand,bump) && release)snap(fixed);
        }
      }
      for(const b of parts)if(b.base){
        b.x=b.base.x+3;b.y=b.base.y-7;b.angle=b.base.angle+.053;
      }
    },
    anchors:()=>parts.slice(0,10).map(pos),
    draw({box,grad,poly,piece,dye,finish,oval,press}){
      for(const b of parts)piece(b,()=>{
        box(-28,-20,56,53,4,'#11061166');
        box(-29,-27,58,59,5,'#481811','#331110',1.2);
        box(-29,-30,58,56,5,grad(-28,-29,28,28,'#cb7443','#96401f','#61261e'),'#733128',1);
        poly([[-27,-26],[-18,-17],[-18,12],[-27,24]],'#fbac6469');
        poly([[-25,24],[-18,13],[18,13],[26,24]],'#491914ac');
        box(-19,-20,38,35,4,grad(-18,-20,19,14,'#d28959','#82371f','#933f22'),'#702c19',1.3);
        // Poured glaze in the recesses follows the piece after each snap.
        const k=28/b.r;
        box(-16,-17,32,29,5,'#923b1d');
        dye(-b.u*k,-b.v*k,92*k,122*k,.91);
        finish(grad(-5,-17,5,12,'#3c140f99','#fff5cc18','#fff0','#430d1377'),'#56200f7a');
        press(0,-2,18,'#ffdeb2','#451807',grad(-8,-14,8,12,'#db8747','#8c381b','#632413'));
      },b.r/28*(b===e.hand && e.pointer.lift ? 1.16 : 1));
    }
  };
}

const pucks=require('./pucks.js');

function peanuts(e) {
  const contents=[[-68,-31],[0,-31],[68,-31],[-35,34],[35,34]];
  const bits=list(88,i=>{
    const b=body((i%11-5)*19+seed(i)*3,Math.floor(i/11)*19-67+seed(i*7)*3,10);
    b.angle=seed(i+3)*tau;b.i=i;
    return b;
  });
  let folded=0,opening=false,unpacked=false;
  const revealed=new Set();
  const exposure=contents.map(()=>0);
  function scoop(d,vx,vy) {
    const close=bits.filter(b=>dist(b,d)<49);
    for(const b of close) {
      const a=Math.atan2(b.y-d.y,b.x-d.x),amount=1-dist(b,d)/62;
      fling(b,vx*.79+cos(a)*490*amount,vy*.79+sin(a)*490*amount,(seed(b.i)*2-1)*12);
      b.loose=true;
    }
    if(close.length)e.sound('rustle',d.x,.36+clamp(len(vx,vy)/1400)*.5);
    contents.forEach(([x,y],i)=>{
      if(len(d.x-x,d.y-y)<46)revealed.add(i);
    });
    if(revealed.size===contents.length)e.ready();
  }
  return {
    key(){
      if(!unpacked)return [0,0,0,-100];
      const [x,y]=contents.find((_,i)=>!revealed.has(i))||contents[0];
      return [x,y,x>0?-134:134,y,550,-340];
    },
    down(d){
      d.flap=!unpacked;
      if(!d.flap)scoop(d,0,-173);
    },
    drag(d,dx,dy){
      if(!d.flap){
        const n=Math.ceil(len(dx,dy)/24);
        for(let i=n-1;i>=0;i--)scoop({x:d.x-dx*i/n,y:d.y-dy*i/n},d.vx,d.vy);
        return;
      }
      if(!opening)folded=clamp(d.travel/113);
      if(folded>.48)opening=true;
      e.sound('tear',d.x,.51);
    },
    up(d,vx,vy,tap,ok){
      if(!d.flap)scoop(d,vx,vy);
      else if(ok){opening=true;e.sound('bump',0,.67);}
    },
    step(dt){
      if(!unpacked){
        if(opening)folded=clamp(folded+dt*3.1);
        else if(!e.pointer)folded=clamp(folded-dt*5);
        if(folded>=1){
          unpacked=true;
          e.prompt('Scoop','Brush the peanuts off all five ubus');
        }
        return;
      }
      const p=e.pointer;
      if(p && !p.flap && e.charge()) {
        for(const b of bits)if(dist(b,p)<55+e.charge()*18) {
          b.vx+=(p.x-b.x)*dt*27*e.charge();
          b.vy+=(p.y-b.y)*dt*27*e.charge();
        }
      }
      if(!bits.some(b=>b.loose))return;
      pile(e,bits,null,dt,4.1,.48,168,148,2);
      // A sweep can knock the foam off neighbouring ubus without the
      // pointer passing directly over them. Those count as finds too.
      if(!e.open)contents.forEach(([x,y],i)=>{
        if(revealed.has(i))return;
        let cover=0;
        for(const b of bits)if((b.x-x)**2+(b.y-y)**2<36**2)cover++;
        exposure[i]=clamp((10-cover)/6);
        if(cover<=2)revealed.add(i);
      });
      if(revealed.size===contents.length)e.ready();
    },
    anchors:()=>unpacked?bits.slice(0,8).map(pos):[[-108,0],[0,0],[107,0]],
    draw({c,poly,box,grad,oval,logo,line,finish,piece,token,at,dye,decal}){
      box(-116,-88,232,198,4,grad(-120,-70,111,88,'#c58849','#f5cc88','#b57338'));
      box(-115,-90,230,182,4,grad(0,-90,0,90,'#56351e','#a56a32'),'#ffda92',4);
      if(unpacked)contents.forEach(([x,y],i)=>{
        const exposed=revealed.has(i)?1:exposure[i];
        if(!exposed)return;
        c.save();c.globalAlpha*=exposed;
        oval(x,y+3,33,32,'#47250c70');
        token(i,x,y,31);
        c.restore();
      });
      function board(s,amount,side){
        at(0,0,side ? pi/2 : 0,()=>{
          const w=side?90:115,hinge=side?115:90;
          const a=amount*pi*.64;
          const far=hinge*(1-cos(a)),spread=15*sin(a),edge=w+spread;
          const panel=grad(0,s*hinge,0,s*far,'#bb7d42','#e4b878','#f6d198');
          poly([[-w,s*hinge],[w,s*hinge],[edge,s*far],[-edge,s*far]],panel,'#ffe6b1',1.4);
          // Once the panel flips over, only plain cardboard faces the player.
          if(side || cos(a)<=0)return;
          // One continuous print across the closed seam. Each half goes
          // with its flap as the tape pulls apart.
          at(0,s*far,0,()=>dye(0,0,edge+2,hinge+4,.52),1,cos(a));
          at(0,s*far,0,()=>{
            const tape=edge-spread*18/hinge;
            poly([[-edge,0],[edge,0],[tape,18],[-tape,18]],grad(0,0,0,18,'#6a401924','#fffac555','#f7e7d24d','#fffadf9d'));
            line([[-tape,18],[tape,18]],'#98703855',1);
            if(s<0){
              box(-70,26,140,49,6,'#59382b');at(0,51,0,()=>logo(0,0,116),1,-1);
            }else{
              // A Cannonball handling label on the outer cardboard.
              at(-53,51,-.08,()=>{
                box(-44,-24,88,48,3,'#fff5d3','#6d3d27',1);
                decal('cannonball',-13,0,51);
                for(const x of [19,31]){
                  line([[x,12],[x,-12]],'#61392c',3.5);
                  line([[x-4,-6],[x,-13],[x+4,-6]],'#61392c',3.5);
                }
              });
              for(let i=0;i<28;i++)box(9+i*3,39,seed(i)*1.6+.7,24,0,'#563122');
            }
          },1,s*cos(a));
        });
      }
      const inner=clamp((folded-.45)/.55),outer=clamp(folded/.62);
      if(unpacked)for(const s of [-1,1]){board(s,1,true);board(s,1,false);}
      if(folded>.34)for(const b of bits)piece(b,()=>{
        const tint=e.colors[b.i%5];
        for(const [offset,col,w] of [[3,'#2317315e',14],[1,'#c2b8ac',13],[0,'#fff4d9',12],[0,tint+'68',12],[-2,'#fffef5cf',6]]){
          c.beginPath(); c.moveTo(-9,offset+5); c.bezierCurveTo(-4,offset+5,-9,offset-7,0,offset);
          c.bezierCurveTo(9,offset+7,3,offset-6,10,offset-5); finish(null,col,w);
        }
        for(let j=0;j<5;j++)oval(seed(b.i+j)*16-8,seed(b.i+j+3)*6-3,.78,.68,'#85683539');
      });
      if(!unpacked) {
        for(const s of [-1,1])board(s,inner,true);
        for(const s of [-1,1])board(s,outer,false);
      }
    }
  };
}
module.exports={ice,chocolate,pucks,peanuts};
