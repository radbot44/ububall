'use strict';
const {artist,body,move,bounds,follow,clamp,cos,sin,len,tau,seed,list,skaters,mark}=require('./common.js');

const tilt=-.055, w=116, h=66, radius=8, coverage=.68;
const turn=(x,y,a)=>[x*cos(a)-y*sin(a),y*cos(a)+x*sin(a)];
const home=[108,91];

// Paint the printed silver just once. Erasing this separate surface leaves
// the ink, sample ubus and ticket border intact under every later stroke.
function coating(spots,scale) {
  const layer=document.createElement('canvas');
  layer.width=2*w*scale; layer.height=2*h*scale;
  const c=layer.getContext('2d');
  c.setTransform(scale,0,0,scale,w*scale,h*scale);
  const {grad,line,oval,box}=artist(c);
  box(-w,-h,2*w,2*h,10,grad(-112,-64,102,51,
    '#8d96ae','#e8effc','#a9b5ca','#fafcff','#bac6da','#8391ac','#e3efff'));
  c.clip();
  // Fine wavy security print and short brushed-metal fibres.
  for(let y=-70;y<71;y+=3) {
    line(list(81,i=>[i*3-120,y+2.8*sin(i*.48+y*.071)]),'#38486c29',.55);
  }
  for(let i=0;i<2100;i++) {
    const x=seed(i*3)*2*w-w,y=seed(i*3+1)*2*h-h;
    c.fillStyle=i%2?'#ffffff62':'#38415a26';
    c.fillRect(x,y,1+seed(i*3+2)*7,.45);
  }
  for(const {x,y} of spots) {
    oval(x,y+1,24,24,null,'#ffffffba',1.4);
    oval(x,y,24,24,null,'#536281af',1.25);
    oval(x,y,21,21,grad(x-18,y-19,x+12,y+17,'#66728988','#dbe9ff99','#fafcffaa','#697c9a66'),'#ffffffa8',.85);
  }
  c.globalCompositeOperation='destination-out';
  return c;
}

// Use the ball's actual face as the silver die. If the SVG finishes
// loading during a stroke, only the remaining foil takes the impression.
function emboss(foil,spots) {
  const die=document.createElement('canvas');
  die.width=die.height=120;
  const g=die.getContext('2d');
  g.drawImage(mark,0,0,120,120);
  g.globalCompositeOperation='source-in';
  const metal=g.createLinearGradient(28,0,80,120);
  ['#354266','#8b99b6','#354464'].forEach((color,i)=>metal.addColorStop(i/2,color));
  foil.save();foil.globalCompositeOperation='source-atop';
  for(const [d,color] of [[1.2,'#f9fdff'],[-.7,'#3c4866'],[0,metal]]) {
    g.fillStyle=color;g.fillRect(0,0,120,120);
    for(const s of spots)foil.drawImage(die,s.x-15+d,s.y-15+d,30,30);
  }
  foil.restore();
}

module.exports=function scratch(e) {
  const spots=[[-72,-31],[72,-31],[0,0],[-72,31],[72,31]]
    .map(([x,y],i)=>({x,y,i,left:0,total:0,found:false}));
  const puck=body(...home,23), flakes=[];
  let foil,stamped=false,crumbs=0;

  // One sample per 2x2 patch tracks newly lifted metal without a GPU readback.
  // Tags 1..5 count toward a face, 6 is plain foil and 0 has already gone.
  const metal=new Uint8Array(w*h).fill(6);
  for(const s of spots) {
    for(let j=0;j<h;j++)for(let i=0;i<w;i++) {
      if((2*i+1-w-s.x)**2+(2*j+1-h-s.y)**2>22**2)continue;
      metal[j*w+i]=s.i+1;
      s.total++;
    }
    s.left=s.total;
  }

  const brush=new Path2D();
  for(let i=0;i<96;i++) {
    const a=tau*i/96, r=radius+seed(i)*3-1.6;
    brush.lineTo(cos(a)*r,sin(a)*r);
  }
  brush.closePath();

  function scrape(x,y) {
    // Interpolate a rough-edged contact patch even on fast swipes.
    foil.save();foil.translate(x,y);
    foil.rotate(x*.31+y*.45);
    foil.fill(brush);foil.restore();
    let lifted=0;
    const col=Math.floor((x+w)/2),row=Math.floor((y+h)/2),reach=radius/2;
    for(let j=Math.max(0,row-reach);j<=Math.min(h-1,row+reach);j++) {
      for(let i=Math.max(0,col-reach);i<=Math.min(w-1,col+reach);i++) {
        const n=j*w+i,tag=metal[n];
        if(!tag)continue;
        const u=2*i+1-w,v=2*j+1-h;
        if((x-u)**2+(y-v)**2>radius**2)continue;
        metal[n]=0;lifted++;
        if(tag<=5)spots[tag-1].left--;
        // A finite supply of shavings. Repeated passes only move them.
        if(++crumbs%10===0){
          const f=body(u,v,.65+seed(n)*1.15);
          f.angle=seed(n+1)*tau;
          flakes.push(f);
        }
      }
    }
    return lifted;
  }
  function rub(d,first=false) {
    foil ||= coating(spots,3);
    const [px,py]=turn(d.x,d.y,-tilt);
    const x=clamp(px,-145,145),y=clamp(py,-136,136);
    const dx=first?0:x-puck.x,dy=first?0:y-puck.y;
    const travel=len(dx,dy);
    if(!travel) {
      puck.x=x;puck.y=y;puck.vx=puck.vy=0;
      if(first)e.sound('bump',x,.39);
      return;
    }
    // Cut a narrow track through intact foil. Where the track is already
    // bare, the puck rocks onto one lip, then the other on the return.
    // Look just beyond the contact patch so a stroke can't chase itself.
    const steps=Math.ceil(travel/3);
    const ux=dx/travel,uy=dy/travel;
    let fresh=0;
    for(let j=steps-1;j>=0;j--){
      const u=x-dx*j/steps,v=y-dy*j/steps;
      const i=Math.floor((u+w+ux*(radius+2))/2),k=Math.floor((v+h+uy*(radius+2))/2);
      const lean=i>=0 && i<w && k>=0 && k<h && !metal[k*w+i] ? radius-1 : 0;
      fresh+=scrape(u+uy*lean,v-ux*lean);
    }
    const speed=clamp(len(d.vx,d.vy)/980);
    // Sweep the whole segment so fast passes push a ridge up on each side.
    for(const f of flakes){
      const t=clamp(((x-f.x)*dx+(y-f.y)*dy)/(travel*travel));
      const a=f.x-x+t*dx,b=f.y-y+t*dy,r=len(a,b);
      const reach=puck.r+f.r;
      if(r>reach)continue;
      const nx=r?a/r:cos(f.angle),ny=r?b/r:sin(f.angle);
      const push=reach-r, kick=(10+speed*48+e.charge()*11)*f.r;
      f.x+=nx*push;f.y+=ny*push;
      f.vx=nx*kick+dx/steps*10;f.vy=ny*kick+dy/steps*10;
      f.spin=(nx-ny)*kick*.14;
    }
    puck.x=x;puck.y=y;puck.angle+=(dx+dy*.3)*.008;
    puck.vx=puck.vy=0;
    for(const s of spots)if(!s.found && s.left<=s.total*(1-coverage)){
      s.found=true;
      e.sound('bump',s.x,.74,{radius:22});
      if(spots.every(p=>p.found))e.ready();
    }
    if(fresh)e.sound('slide',x,.44+speed*.52);
    else if(Math.abs(x)<134 && Math.abs(y)<115)e.sound('rustle',x,.14+speed*.24);
  }
  return {
    key(){
      // Work across one face and back, including when the player has
      // already cleared part of it by hand.
      const s=spots.findLast(s=>!s.found);
      const dir=s.reverse?-1:1;
      s.reverse=!s.reverse;
      return [...turn(s.x-25*dir,s.y,tilt),...turn(s.x+25*dir,s.y,tilt)];
    },
    down(d){
      if(!d.key)return rub(d,true);
      const [x,y]=turn(d.x,d.y,-tilt);
      d.lift={x,y,fromX:puck.x,fromY:puck.y};
    },
    drag(d){
      // Lift the puck to the next stroke without scratching on the way.
      if(d.lift){
        const {x,y,fromX,fromY}=d.lift,t=clamp(d.travel/8);
        puck.x=fromX+(x-fromX)*t;puck.y=fromY+(y-fromY)*t;
        if(t<1)return;
        d.lift=null;
      }
      rub(d);
    },
    step(dt){
      if(!e.pointer){
        follow(puck,...home,156,21,dt);
        puck.angle*=Math.exp(-dt*11);
      }
      for(const f of flakes) {
        move(f,dt,8.5);bounds(f,151,137,.45);
      }
    },
    anchors(){
      const points=spots.map(s=>turn(s.x,s.y,tilt));
      if(e.pointer)points.splice(2,1,turn(puck.x,puck.y,tilt));
      return points;
    },
    draw(t) {
      const {c,at,grad,radial,finish,oval,box,line,poly,logo,dye,token,piece}=t;
      foil ||= coating(spots,c.canvas.width<300?1:3);
      if(!stamped && mark.naturalWidth){emboss(foil,spots);stamped=true;}
      at(0,0,tilt,()=>{
        // Die-cut admission ticket, with thumb notches at the tear-off stub.
        function card(){
          c.beginPath();
          c.moveTo(-126,-121); c.lineTo(126,-121);c.arcTo(134,-121,134,-113,8);
          c.lineTo(134,69);c.bezierCurveTo(121,69,121,85,134,85);
          c.lineTo(134,101);c.arcTo(134,109,126,109,8);
          c.lineTo(-126,109);c.arcTo(-134,109,-134,101,8);
          c.lineTo(-134,85);c.bezierCurveTo(-121,85,-121,69,-134,69);
          c.lineTo(-134,-113);c.arcTo(-134,-121,-126,-121,8);c.closePath();
        }
        at(0,4,0,()=>{card();finish('#675e6a','#292039',1.6);});
        card();dye(0,-6,136,121);
        finish(grad(0,-121,0,112,'#ffffff55','#ffffff00','#14143755'),'#fff1cf',2.6);
        c.save();c.clip();
        box(-134,77,268,35,0,'#fff2d8');
        c.setLineDash([4,3]);line([[-126,77],[126,77]],'#31243eae',1.3);c.setLineDash([]);
        for(const s of spots){
          const x=-102+s.i*21;
          oval(x,94,6,6,s.found?e.colors[s.i]:'#ded4c2','#363146',1.5);
          if(!s.found && s.left<s.total){
            c.beginPath();c.arc(x,94,4.4,-tau/4,tau*((1-s.left/s.total)/coverage-.25));
            finish(null,'#433858',1.9);
          }
          if(s.found)oval(x-1.5,92,1.55,1.55,'#ffffffad');
        }
        for(let i=0;i<39;i++){
          const x=5+i*2;
          c.fillStyle='#28253b';c.fillRect(x,86,seed(i)>.5?1.5:.76,14);
        }
        // Cut the two skaters from the Knockout illustration into the
        // corners of a match ticket. Keep the newsprint grid upright.
        box(-134,-118,268,47,0);c.clip();
        at(0,-94,-tilt,()=>{
          c.translate(-139,-33);
          ububallMould.halftone(c,278,66,.46,ububallMould.DOTS);
        });
        const {knockout}=skaters;
        if(knockout){
          c.drawImage(knockout,28,205,226,156,-133,-118,68,47);
          c.drawImage(knockout,263,205,226,156,65,-118,68,47);
        }
        poly([[-73,-119],[73,-119],[61,-70],[-61,-70]],'#10131b');
        logo(0,-94,113);
        c.restore();

        box(-119,-69,238,138,13,'#151c34','#fff6d7',1.3);
        box(-w,-h,2*w,2*h,10);
        c.save();c.clip();
        dye(0,0,w+2,h+2,.72);
        for(const s of spots){
          oval(s.x,s.y,26,26,'#131531ae','#ffffffb9',1.1);
          token(s.i,s.x,s.y,23);
        }
        c.drawImage(foil.canvas,-w,-h,2*w,2*h);
        c.restore();
        // Batch the little bent slivers, then catch the light on their lips.
        const curls=new Path2D();
        for(const f of flakes) {
          const a=cos(f.angle)*f.r,b=sin(f.angle)*f.r;
          curls.moveTo(f.x-a,f.y-b);curls.lineTo(f.x+b*.64,f.y-a*.64);curls.lineTo(f.x+a,f.y+b);
        }
        c.save();c.strokeStyle='#1a203a9c';c.lineWidth=2;c.stroke(curls);
        c.translate(0,-.8);c.strokeStyle='#8994ad';c.lineWidth=1.7;c.stroke(curls);
        c.translate(0,-.45);c.strokeStyle='#eff6ff';c.lineWidth=.85;c.stroke(curls);c.restore();
        piece(puck,()=>{
          oval(1,6,27,26,radial(1,6,27,'#070920ac','#07092088','#07092000'));
          t.puck();
        });
      });
    }
  };
};
