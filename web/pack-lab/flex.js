'use strict';
const {body,move,bounds,stringStep,pi,tau,cos,sin,len,clamp,dist,nearest,list,polar,pos,seed,grip,pull,fling,pile}=require('./common.js');

function bubblewrap(e) {
  const cells=list(25,i=>({x:i%5*46-92,y:Math.floor(i/5)*46-92,pop:false,z:0,v:0,
    player:[6,8,12,16,18].indexOf(i)}));
  let side=false, flip=0, count=0;
  const intact=b=>b.pop===side;
  function pop(b) {
    if(!intact(b) || flip>0) return;
    b.pop=!side; b.v=11;
    e.sound('wrap',b.x,.62+seed(count+11)*.36,{reverse:side});
    if(++count>=9)e.ready();
  }
  return {
    key(){return pos(cells.find(intact)||cells[12]);},
    down(d){
      d.flip=e.open;d.full=count===cells.length;
      const b=nearest(cells,d);
      if(dist(d,b)<27)pop(b);
    },
    drag(d,dx,dy){
      const n=Math.ceil(len(dx,dy)/14);
      for(let i=0;i<n;i++){
        const p={x:d.x-dx*i/n,y:d.y-dy*i/n},b=nearest(cells,p);
        if(dist(b,p)<24)pop(b);
      }
    },
    up(d,vx,vy,tap,ok) {
      if(ok && flip<=0 && d.flip && (d.y<d.sy-75 || d.full && tap)) {
        flip=1; side=!side; count=cells.length-count;
        e.sound('rustle',0,.8);
      }
    },
    step(dt) {
      flip=Math.max(0,flip-dt*3);
      for(const b of cells) { b.v-=(b.z*500+b.v*21)*dt; b.z+=b.v*dt; }
    },
    anchors:()=>cells.filter(b=>!intact(b)).map(pos),
    draw({c,at,box,oval,line,grad,radial,finish,dye,badge,looks}) {
      const face=cos(flip*pi), height=246, rim=3;
      // Edge on, only the thickness of the plastic is visible. The fixed
      // step lands at a quarter turn exactly. Keep the face's clips, ink
      // and gradients out of that singular transform.
      if(Math.abs(face)*height<=rim) {
        return at(0,0,-.035,()=>line([[-122,0],[122,0]],'#c2ebff',rim));
      }
      at(0,0,-.035,()=>{
        box(-122,-122,244,height+1,13,'#3462aaa8','#87b8e9',2);
        box(-122,-124,244,height,13,'#87d7ff');
        dye(0,0,125,126,.9);
        finish(grad(-120,-120,108,120,'#edfcffad','#a2dfff30','#4375c824','#9382ce14','#b3daff88'),'#f2feff',2);
        box(-118,-120,236,238,10,null,'#ffffff9c');
        for(const b of cells) at(b.x,b.y,0,()=>{
          const up=intact(b)!==(face<0);
          oval(1,2,22,22,'#15296048','#e1faffbb',1);
          if(b.player>=0)badge(0,0,18,e.colors[b.player],up?looks[b.player]:'hit');
          oval(0,0,20,20,up ? radial(-8,-10,32,'#fff','#effcffba','#ffffff14','#19246c73','#cffaffab') :
            grad(-8,-20,10,18,'#222251a1','#32579736','#a2d3ee55','#d7f9ffb0'),'#f7ffffa8',1);
          if(up) {
            c.beginPath(); c.arc(0,0,16,3.56,4.95); finish(null,'#fff',3);
            oval(11,7,3,2,'#fffd');
            oval(-4,13,8,2,'#ffffff71');
          } else if(b.player<0) {
            for(let j=0;j<7;j++) {
              const a=j*tau/7+b.x;
              line([polar(a,15),polar(a+.25,8),polar(a,3)],j%2?'#ffffff79':'#31539877',1.3);
            }
            oval(0,0,4,3,'#293c755a');
          }
        },1+b.z*.3,1-b.z*.5);
      },1,Math.abs(face));
    }
  };
}

function bands(e) {
  const loose=[];
  let second, n=0;
  const layers=55;
  const radius=()=>105*Math.sqrt((layers-loose.length)/layers);
  const tint=e.colors;
  function loop(t,a,r,i,stretch=1) {
    const {at,oval}=t;
    at(0,0,a,()=>{
      oval(0,1,r,r*.34,null,'#22142b78',9);
      oval(0,0,r,r*.34,null,tint[i%tint.length],6);
      oval(0,-1.6,r,r*.34,null,'#ffffff70',1.8);
    },stretch,1/stretch);
  }
  return {
    key(){const a=n*2.39; return [...polar(a,43),...polar(a,148),...polar(a,640)];},
    second(p){second=p;},
    down(d) {
      const b=nearest(loose,d);
      if(b && (n===layers || !d.key && dist(d,b)<24 && len(d.x,d.y)>radius()))grip(d,b);
    },
    drag(d){
      if(d.b && !second)pull(d);
      if(d.travel>12)e.sound('wrap',d.x,.27+clamp(d.travel/200)*.43);
    },
    up(d,vx,vy,tap,ok){
      const start=second||{x:d.sx,y:d.sy};
      const ax=d.x-start.x,ay=d.y-start.y;
      const a=tap ? n*2.39 : Math.atan2(ay,ax);
      if(ok && !d.b && (tap || d.travel>30)) {
        const b=body(cos(a)*radius(),sin(a)*radius(),15);
        b.color=n++; b.bounce=1; loose.push(b);
        fling(b,cos(a)*560+vx*.52,sin(a)*560+vy*.52,7);
        if(n>=4)e.ready();
        if(n===layers)e.prompt('Reveal','Flick or stretch the loose bands');
      } else if(d.b) {
        fling(d.b,second ? -ax*9 : vx,second ? -ay*9 : vy,8);
        d.b.bounce=1;
      }
      second=null; e.sound('bump',d.x,.88);
    },
    step(dt) {
      pile(e,loose,e.hand,dt,2.4,.81,170,150);
      for(const b of loose) b.bounce*=Math.exp(-dt*4);
    },
    anchors:()=>loose.map(pos),
    shadow:()=>[0,135,Math.max(38,radius())],
    draw(t) {
      const {oval,radial,at,thread,face}=t;
      const r=radius();
      // The last turns are open loops, with no solid center left over.
      if(layers-n<=6) {
        for(let i=0;i<layers-n;i++)loop(t,i*2.4,r+5,layers-i-1);
      }else at(0,0,0,()=>{
        oval(0,0,100,100,tint[(layers-1)%tint.length]);
        for(let i=0;i<layers-n;i++) {
          const h=seed(i)*154-77, w=Math.sqrt(10000-h*h);
          at(0,0,i*2.4,()=>{
            const pts=list(19,j=>{const u=j/9-1;return [u*w,h*(1-.65*Math.sqrt(1-u*u))];});
            thread(pts,tint[(layers-i-1)%tint.length],9+i%4);
            // Screen-print the wristbands along their actual curves.
            if((layers-1-i)%3===0)for(const j of [4,9,14]){
              const [x,y]=pts[j],a=pts[j-1],b=pts[j+1];
              at(x,y,Math.atan2(b[1]-a[1],b[0]-a[0]),()=>{
                face(0,.6,5.5,'mark','#16183191','#16183191');
                face(0,0,5.5,'mark','#fff8e7ec','#fff8e7ec');
              });
            }
          });
        }
        oval(0,0,105,105,radial(-33,-46,148,'#ffffff42','#ffffff00','#400f2944','#190c248a'));
      },r/102);
      for(const b of loose) {
        if(b===e.hand && second)continue;
        const scale=b===e.hand ? 1+clamp(len(b.vx,b.vy)/1000) : 1+.27*b.bounce*sin(e.time*40);
        at(b.x,b.y,b===e.hand ? Math.atan2(b.vy,b.vx) : b.angle,()=>loop(t,0,18,b.color,scale));
      }
      const d=e.pointer;
      if(d && (!d.b || second)){
        const base=second||{x:0,y:0}, dx=d.x-base.x, dy=d.y-base.y;
        const angle=Math.atan2(dy,dx), l=len(dx,dy);
        at(base.x,base.y,angle,()=>{
          // The near side curves around the ball, with a rounded bend
          // over the finger. Between two fingers the entire loop is free.
          const wide=second ? 7 : r*.78;
          const back=second ? 7 : r*.55;
          const arc=list(19,i=>[-back*sin(pi*i/18),wide*cos(pi*i/18)]);
          const bend=list(11,i=>[l+4*sin(pi*i/10),-4*cos(pi*i/10)]);
          thread([...arc,...bend,arc[0]],tint[(d.b?.color??n)%tint.length],6);
        });
      }
    }
  };
}

function yarn(e) {
  const ball=body(-20,-12,91), rope=list(31,i=>body(38+i*2.8,55+26*sin(i*.135),3));
  const tip=rope.at(-1);
  let unwind=0,turn=0;
  return {
    key:()=>[tip.x,tip.y,tip.x>10?-137:138,108,240,82,36],
    down(d){
      grip(d,!d.key && dist(d,ball)<ball.r*.85 && dist(d,tip)>36 ? ball : tip);
      d.winding=e.open && d.b===tip;
    },
    drag(d,dx,dy){
      if(d.b===ball)pull(d,167-ball.r,145-ball.r);
      else pull(d);
      const r=dist(tip,ball);
      const delta=r-len(d.b.x-dx-(d.b===ball?tip:ball).x,d.b.y-dy-(d.b===ball?tip:ball).y);
      const old=unwind;
      // Sliding across the ball can keep pulling yarn out of it. A fresh
      // grip on the loose end lets the player intentionally wind it back.
      const amount=d.winding && delta<0 ? delta*1.58 : len(dx,dy);
      unwind=clamp(unwind+amount/213);
      turn+=(unwind-old)*5;
      ball.r=91-47*unwind;
      if(unwind>.69)e.ready();else if(unwind<.38)e.ready(false);
      e.sound('rustle',d.x,.31+.55*clamp(len(d.vx,d.vy)/1050),{reverse:delta<0});
    },
    up(d,vx,vy,tap){
      fling(d.b,vx,vy,vx*.009);
      if(tap){ball.vx=ball.x>0?-450:450;ball.spin=7;}
    },
    step(dt){
      if(e.hand!==ball) {
        const tension=Math.max(0,dist(ball,tip)-ball.r-92-unwind*124);
        const a=Math.atan2(tip.y-ball.y,tip.x-ball.x);
        ball.vx+=cos(a)*tension*dt*32;ball.vy+=sin(a)*tension*dt*32;
        move(ball,dt,2.45);
        const hit=bounds(ball,167,145);
        if(hit>90)e.sound('bump',ball.x,hit/900);
        turn+=ball.vx*dt/ball.r;
      }
      const root=rope[0];
      root.x=ball.x+ball.r*.54;root.y=ball.y+ball.r*.68;
      stringStep(rope,dt,e.hand,root,4.25+unwind*6,165,145);
    },
    shadow:()=>[ball.x,Math.min(152,ball.y+ball.r+19),ball.r*.9],
    anchors:()=>rope.filter((_,i)=>i%7===0).map(pos),
    draw({at,oval,thread,radial,bead,grad,dye,c,line}){
      // Round over adjacent links without changing the physical rope.
      const strand=[pos(rope[0])];
      for(let i=1;i<rope.length-1;i++){
        const p=rope[i-1],q=rope[i],s=rope[i+1];
        strand.push([(p.x+q.x)/2,(p.y+q.y)/2],[(p.x+6*q.x+s.x)/8,(p.y+6*q.y+s.y)/8]);
      }
      strand.push(pos(tip));
      thread(strand,grad(...strand[0],...strand.at(-1),...e.colors),6);
      at(ball.x,ball.y,turn,()=>{
        oval(0,0,100,100);
        dye(0,0,102,102);
        oval(0,0,100,100,'#12142945');
        for(let i=0;i<12;i++) at(0,0,i*2.39,()=>{
          for(let j=0;j<11;j++) {
            const h=68-j*5-(i%3)*26, w=Math.sqrt(9999-h*h);
            const pts=list(25,k=>{
              const u=k/12-1;
              return [u*w,h-23*(1-u*u)+sin(k*.97+j)*.53];
            });
            // The dye changes gradually along the yarn as it winds around.
            thread(pts,grad(-w,-j*4,w,10+j*4,e.colors[(i+4)%5],e.colors[i%5],e.colors[(i+1)%5]),5.5);
          }
        });
        oval(0,0,103,103,radial(-38,-45,145,'#ffcece4d','#f24c9000','#56053891'));
        // The last coils are sewn into the ball like a knitted mascot.
        for(const s of [-1,1]){
          const loop=list(41,i=>[s*28+23*cos(i*tau/40),-15+23*sin(i*tau/40)]);
          line(loop,'#211936a6',17);thread(loop,'#fff3d7',14);
          c.setLineDash([1.2,5]);line(loop,'#ab774956',13);c.setLineDash([]);
        }
        thread([[-29,36],[29,36]],'#ff6793',16);
        c.setLineDash([1.5,4]);line([[-27,36],[27,36]],'#981e564f',15);c.setLineDash([]);
      },ball.r/100);
      bead(tip.x,tip.y,8,e.colors.at(-1));
    }
  };
}

function bag(e) {
  const strings=[-1,1].map(s=>list(16,i=>body(s*(27+i*5),-67+i*7,5)));
  let gap=0;
  return {
    key:()=>[0,-82,129,-78],
    down(d) {
      const tip=nearest(strings.map(a=>a.at(-1)),d);
      if(!d.key && dist(d,tip)<39)grip(d,tip);
      d.start=gap;
    },
    drag(d){
      if(d.b)pull(d);
      const delta=d.b ? -d.travel : Math.abs(d.x-d.sx)+Math.abs(d.y-d.sy)*.45;
      gap=clamp(d.start+delta/118);
      if(gap>.8)e.ready();else if(gap<.49)e.ready(false);
      e.sound('rustle',d.x,.55);
    },
    up(d,vx,vy,tap){if(d.b)fling(d.b,vx,vy);},
    step(dt){
      strings.forEach((rope,i)=>{
        const p=rope[0]; p.x=(i*2-1)*(27+gap*74); p.y=-67;
        stringStep(rope,dt,e.hand,p,9-gap*3,164,147);
        const b=rope.at(-1);
        if(b!==e.hand) {
          b.vx+=(i*2-1)*dt*359;
          if(len(b.vx,b.vy)>540)e.sound('bump',b.x,.42);
        }
      });
    },
    anchors:()=>[pos(strings[0].at(-1)),[-20,-78],[20,-78],pos(strings[1].at(-1))],
    draw({c,grad,thread,finish,dye,wrapLabel,bead,line,poly,press}){
      const w=27+gap*74, depth=4+gap*22;
      // A continuous gathered hem runs round both sides. Pleats are steeper
      // near the cinch and flatten as the drawstring pays out.
      function edge(side,offset=0){
        return list(109,i=>{
          const u=i/54-1, arch=Math.sqrt(Math.max(0,1-u*u));
          const phase=u*29+.91*sin(u*8)+side*.8;
          const pleat=(sin(phase)+.33*cos(phase*2))*(5-3*gap);
          return [u*(w+10),-96+arch*(side*depth+pleat+offset)];
        });
      }
      const back=edge(-1),front=edge(1);
      const seam=list(109,i=>{const u=i/54-1;return [u*w,-67+(5+10*gap)*(1-u*u)+1.2*sin(21*u)];});
      const cloth=grad(-106,-20,110,5,'#28133599','#82449d07','#ffdfed18','#61134a0a','#32113f8a');
      c.beginPath();c.moveTo(-w-10,-96); c.bezierCurveTo(-w+4,-40,-164,87,-76,109);
      c.bezierCurveTo(-45,124,55,123,76,109); c.bezierCurveTo(161,89,w-7,-50,w+10,-96);
      c.closePath();
      // The sides bow out to 123 units when open. Stretch the dye with the cloth.
      dye(0,21,117+10*gap,119);
      finish(cloth,'#39104488',1.6);
      finish(grad(0,-72,0,122,'#2413327a','#ffe9ff24','#fff9d605','#1905287b'));
      c.save();c.clip();
      // Sew the patch into the cloth before shading the folds. The seam
      // drops ten units as the bag opens and the patch follows partway.
      wrapLabel(26+gap*6,gap);
      for(let i=-6;i<=6;i++){
        const [x,y]=seam[54+i*9],middle=i*17+sin(i*2)*5,u=i*15.5+sin(i*7)*6;
        const flare=(1+cos(i*2.4))*4;
        c.beginPath();c.moveTo(x-3,y);c.bezierCurveTo(x-5,-29,middle-2,25,u-4-flare,124);
        c.bezierCurveTo(middle+1,39,x+1,-24,x+4,y);
        finish(grad(0,y+5*sin(i),0,111+flare*3,'#250c3c84','#45184b08','#45184b00','#20063261'));
        c.beginPath();c.moveTo(x+4,y);c.bezierCurveTo(x+3,-20,middle,44,u,121);
        c.bezierCurveTo(middle+7,67,x+5,-9,x+7,y);
        finish(grad(0,y,0,114+flare*3,'#ffebfa66','#fff4d606','#fff9da00','#fff9da3b'));
      }
      c.restore();
      // The back hem rolls down into shadow inside the bag.
      const facing=edge(-1,depth*.48);
      poly(back.concat(front.slice().reverse()),grad(0,-96-depth,0,-96+depth,'#54233f','#200e29','#0c0712'));
      poly(back.concat(facing.slice().reverse()),'#2f102e');
      dye(0,-96,w+11,depth+10,.36);
      finish(grad(0,-96-depth,0,-96,'#260d2699','#160c21'));
      line(back,'#ffdfdca8',2.3);
      poly(front.concat(seam.slice().reverse()),'#84328e');
      dye(0,-49,w+12,76,.86);
      for(let i=0;i<108;i+=12){
        const x=front[i][0],end=front[i+12][0];
        const fold=grad(x,0,end,0,'#290b3c85','#78376522','#fff6ed7a','#59133322','#2a04365c');
        poly(front.slice(i,i+13).concat(seam.slice(i,i+13).reverse()),fold);
      }
      line(front,'#fff3eab3',2.5);
      line(seam,'#321330a8',10);thread(seam,'#ffcc57',6);
      for(const rope of strings) {
        thread(rope.map(pos),'#ffca52',5);
        const b=rope.at(-1);
        bead(b.x,b.y,12,'#ffbf43');
        press(b.x,b.y,11,'#ffea94','#723408','#ab5208');
      }
    }
  };
}
module.exports={bubblewrap,bands,yarn,bag};
