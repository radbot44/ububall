'use strict';
const {body,move,bounds,pi,tau,cos,sin,len,clamp,list,polar,pos,seed,steel,follow,grip,pull,fling}=require('./common.js');

function zipper(e) {
  let t=0,swing=0,speed=0;
  const x=()=>t*211-105;
  const gap=u=>Math.max(0,t-(u+105)/211)*sin(clamp((u+116)/232)*pi)*79;
  return {
    key:()=>[x(),0,x()+80,0],
    down(d){d.start=t;},
    drag(d,dx,dy){
      const prev=t;
      t=clamp(d.start+(d.x-d.sx)/211);
      speed=clamp(speed-dx*.086,-9,9);
      if(Math.floor(t*29)!==Math.floor(prev*29))e.sound('wrap',x(),.36+clamp(Math.abs(d.vx)/1350)*.52,{reverse:dx<0});
      if(t>.92)e.ready();else if(t<.84)e.ready(false);
    },
    up(d,vx,vy,tap){speed+=tap ? 10 : clamp(-vx/110,-8,8);},
    step(dt){speed-=(swing*215+speed*8)*dt; swing+=speed*dt;},
    anchors:()=>[[x(),-5],[-98,-12],[-33,gap(-33)+12],[97,9]],
    draw({c,grad,box,at,line,poly,oval,dotPrint,logo,dye,finish,press}){
      box(-135,-94,270,193,29,'#143752');
      box(-135,-99,270,192,28,'#009c9d');
      dye(0,-3,137,98,.84);
      finish(grad(-71,-98,10,89,'#dbfffba6','#c4fff82c','#01848615','#002c449c'),'#defefaaf',2);
      c.save();c.clip();
      dotPrint(-135,-96,275,194,5);
      for(let i=0;i<26;i++){
        const x=i*10-126;
        line([[x,-95],[x+4+sin(i)*6,-66],[x+12,20],[x-6,93]],'#103e5921',3);
      }
      c.restore();
      c.setLineDash([4,4]);box(-126,-90,252,175,22,null,'#dcffeda3',2);c.setLineDash([]);
      // The zipper is the mouth. The stitched eyes track the moving tab,
      // squeezing shut as the upper seam bunches beneath them.
      const squeeze=clamp(gap(-22)/44);
      at(0,-55-23*squeeze,0,()=>{
        if(squeeze>.66){
          // Trade the tracking pupils for the skaters' squeezed-shut
          // expression before the teeth can flatten the eyes into slits.
          for(const s of [-1,1]){
            const pts=[[s*33,-6],[s*9,1],[s*33,7]];
            line(pts,'#15152d',10);line(pts,'#fff6da',5);
          }
          return;
        }
        for(const side of [-1,1]){
          oval(21*side,0,24,24,'#15152d');
          oval(21*side,0,21,21,'#fff6da');
        }
        for(const side of [-1,1]){
          const px=21*side+(t-.5)*17;
          oval(px,4,9,11,'#19172c');oval(px-2,0,2.5,3,'#fff');
        }
      },1,squeeze>.66?1:1-squeeze*.51);
      const edge=s=>list(48,i=>{const u=i*4.94-116;return [u,s*(gap(u)+7)-12];});
      poly(edge(-1).concat(edge(1).reverse()),grad(0,-56,0,32,'#050819','#14132a','#322249'));
      for(const s of [-1,1]){
        const pts=edge(s);
        line(pts,'#04515b',19);line(pts,'#183042',13);
        for(let i=0;i<32;i++){
          const u=-111+i*7+(s>0?3:0),y=s*(gap(u)+6)-12;
          at(u,y,Math.atan2(s*(gap(u+3)-gap(u)),3),()=>{
            box(-2.8,-6,5.6,12,1.4,grad(-3,0,3,0,...steel));
          });
        }
      }
      box(-46,34+18*t,92,36-6*t,8,'#121428');
      logo(0,52+15*t,79);
      at(x(),-12,0,()=>{
        box(-13,-14,26,31,7,'#16212a88');
        box(-13,-16,26,29,6,grad(-13,0,13,0,...steel),'#edf6ff');
        at(0,-5,swing,()=>{
          box(-8,0,18,54,7,'#060b2866');
          box(-10,-2,20,51,7,grad(-8,0,9,0,...steel),'#fff',1.2);
          box(-5,15,10,14,4,'#092e3f','#848e9d',2);
          press(0,39,8,'#fff','#384664','#526385');
          oval(0,5,5,5,'#4b5463','#fff');
        });
      });
    }
  };
}

function tin(e) {
  const lid=body(0,0,36); let snapping=false,locked=true;
  // Frame the two halves together as they slide apart, even on phones.
  // Keep the original scale at rest and leave room above for the title.
  const scale=()=>1-.15*clamp(len(lid.x,lid.y)/154);
  const project=(x,y)=>[(x-lid.x*.48)*scale(),(y-lid.y*.5)*scale()];
  // The contact point is on the projected metal face. Measure the arm
  // there, even when the camera has pulled back to fit both halves.
  function turn(d,dx,dy){
    return d.armX*dy-d.armY*dx;
  }
  return {
    key(){
      const [x,y]=project(lid.x,lid.y-68);
      return [x,y,x+142-lid.x,y-47-lid.y,530,-66];
    },
    down(d){
      const [x,y]=project(lid.x,lid.y-3);
      const rx=113*scale(),ry=109*scale();
      const u=(d.x-x)/rx,v=(d.y-y)/ry,reach=Math.max(1,len(u,v));
      d.armX=u/(reach*ry);d.armY=v/(reach*rx);
      grip(d,lid);locked=snapping=false;
    },
    drag(d,dx,dy) {
      pull(d,157,123);
      const r=len(lid.x,lid.y);
      if(r<70) { const s=.61+.39*r/70;lid.x*=s;lid.y*=s; }
      lid.angle+=turn(d,dx,dy);
      if(r>101)e.ready();
      e.sound('slide',lid.x,.48);
    },
    up(d,vx,vy,tap) {
      fling(lid,vx,vy,tap?0:turn(d,vx,vy));
      if(tap)snapping=true;
    },
    step(dt) {
      if(e.hand || locked)return;
      const r=len(lid.x,lid.y);
      if(r>101)e.ready();
      if(snapping || r<86 && len(lid.vx,lid.vy)<620) {
        snapping=true;
        // The magnet seats the center. A round lid has no preferred angle.
        follow(lid,0,0,330,20,dt);
        if(r<3) {
          locked=true;lid.x=lid.y=lid.vx=lid.vy=lid.spin=0;
          e.ready(false);e.sound('bump',0,1);
        }
      } else {
        move(lid,dt,4.4);
        // Keep the bounce short of the magnet's capture radius. The
        // impact acts through the center, so it adds no extra twist.
        const rebound=120/Math.max(250,Math.abs(lid.vx),Math.abs(lid.vy));
        const spin=lid.spin,v=bounds(lid,191,154,rebound);
        lid.spin=spin;
        if(v>85)e.sound('bump',lid.x,v/900);
      }
    },
    shadow:()=>[...project(0,126),110*scale()],
    anchors:()=>[project(lid.x-62,lid.y),project(lid.x+56,lid.y-22),project(0,32)],
    draw({c,oval,grad,radial,piece,token,logo,dye,finish}){
      c.translate(...project(0,0));c.scale(scale(),scale());
      const plate=grad(-111,-51,108,70,...steel);
      oval(0,8,111,108,plate,'#252943',2);
      oval(0,0,110,106,plate,'#fff');
      oval(0,0,98,95,radial(-25,-30,115,'#929aaf','#2b334b','#121522'),'#3f4354',3);
      e.colors.forEach((_,i)=>token(i,...polar(i*tau/5-pi/2,58),32));
      piece(lid,()=>{
        // Keep the shadow, lower rim and reflection on the lit side. Spin
        // the printed metal in its own plane before foreshortening it.
        c.rotate(-lid.angle);
        oval(4,10,114,109,'#0b132343');
        oval(0,3,113,109,plate,'#4c3935');
        c.save();c.translate(0,-3);c.scale(1,109/113);c.rotate(lid.angle);
        oval(0,0,113,113,'#d53239');
        dye(0,0,119,119,.94);
        c.restore();
        finish(grad(-70,-100,54,108,'#ffebaa80','#fb6d360c','#7e031036','#39041d8c'),'#ffe99e',3);
        oval(0,-4,103,99,null,'#51203577',3);
        oval(0,-5,101,98,null,'#ffe389',2);
        c.save();c.translate(0,-3);c.scale(1,109/113);c.rotate(lid.angle);
        for(let i=0;i<24;i++) {
          const [x,y]=polar(i*tau/24,91);
          oval(x,y,2.5,2.5,'#ffe593');
        }
        oval(0,0,78,78,'#1d2443','#ffca6d',3);
        dye(0,0,81,81,.27);
        finish(radial(-14,5,81,'#131831c9','#19173494','#170a3100'));
        oval(0,0,72,72,null,'#ffefab80',1);
        logo(0,-1,128);
        c.restore();
        oval(0,-4,108,104,radial(-54,-80,169,'#fff8','#ffffff00','#21063728'));
      });
    }
  };
}

function can(e) {
  let peel=0,bend=0,v=0;
  const ring=()=>-73+peel*151;
  const seats=e.colors.map((_,i)=>polar(i*tau/5-pi/2,59));
  function inside({c,oval,grad,radial,finish,token},y) {
    // The recessed floor sits just below the rolled steel rim. Its ribs
    // and the contact shadows stay visible through a shallow film of oil.
    oval(0,0,103,100,grad(-100,-17,100,18,'#534d3a','#e8e3c9','#9c9172','#625940','#faf4ce','#94866b'));
    oval(0,4,99,94,grad(-72,-68,69,80,'#786038','#cda548','#fae8a8','#bba15b','#dfc685'),'#746339',1.2);
    for(const r of [22,87,93]){
      oval(0,4,r,r*.95,null,'#79521b72',1.6);
      oval(0,5,r,r*.95,null,'#fffbe193',1);
    }
    // The liquid catches the light along the edge of each ubu.
    for(const [x,cy] of seats){
      const z=cy+3;
      oval(x,z,37,37,radial(x+1,z+2,37,'#44351d','#4a301d','#775124c4','#a7771900'));
      oval(x,z,35.5,35.5,null,'#95650da6',1);
      c.beginPath();c.arc(x,z,35.4,.24,1.81);
      finish(null,'#fffee1d9',1.2);
    }
    seats.forEach(([x,z],i)=>token(i,x,z+2,34));
    oval(0,0,103,100,radial(0,6,105,'#ffde6505','#ffde6509','#f9c03912','#66391448'));
    // The film rises against the rims. Its broken highlights shift with
    // the pull, then settle with the last wobble of the roll.
    for(const [i,[x,z]] of seats.entries()){
      const a=3.9+sin(i*2.3+peel*4)*.55+bend*.28;
      const r=32+cos(i*5+peel*6)*.8;
      c.beginPath();c.arc(x,z+2,r,a-.32,a+.23);
      finish(null,'#fffde255',2.1);
      c.beginPath();c.arc(x,z+2,r,a-.26,a-.05);
      finish(null,'#fffdf0b0',1.2);
      c.beginPath();c.arc(x,z+2,r,a+.32,a+.38);
      finish(null,'#fffdf09c',1.4);
    }
    // A broad window reflection bends as the tab rocks. Keep the slick
    // translucent so the five colors still read through the surface.
    const glint=-47+peel*33+9*bend;
    c.fillStyle=grad(glint-24,-21,glint+24,26,'#fffced00','#fffde720','#fffcea0c','#fffff956','#fffce711','#fffce700');
    c.fillRect(-104,-102,208,204);
    for(let i=0;i<10;i++){
      const a=seed(i+4)*tau;
      c.beginPath();c.ellipse(0,3,96,92,0,a,a+.025+.13*seed(i+62));
      finish(null,'#fffce3c9',.7+seed(i+33));
    }
    c.fillStyle=grad(0,y-33,0,y,'#37251000','#36220738','#291e18aa');
    c.fillRect(-104,y-33,208,33);
  }
  return {
    key:()=>[0,ring(),0,ring()+63],
    down(d){d.p=peel;},
    drag(d,dx,dy){
      const old=peel;
      peel=clamp(d.p+(d.y-d.sy)/151);
      v=clamp(v+dx*.12,-14,14);
      if(peel>.86)e.ready();else if(peel<.72)e.ready(false);
      if(Math.abs(old-peel)>.001)e.sound('tear',d.x,.44+.46*clamp(Math.abs(d.vy)/1150),{reverse:dy<0,progress:peel});
    },
    up(d,vx,vy,tap) {
      v=tap ? 13 : clamp((vy+vx)/89,-14,14);
      e.sound('bump',d.x,.81);
    },
    step(dt){v-=(bend*298+v*5.4)*dt; bend+=v*dt;},
    anchors:()=>[[0,ring()],[-79,-29],[76,29]],
    draw(t) {
      const {c,oval,at,box,grad,finish,dye,press}=t;
      const metal=grad(-116,-60,113,81,...steel);
      const y=-101+peel*189;
      oval(0,10,116,111,grad(-115,0,115,0,...steel),'#393953',2);
      oval(0,-2,117,113,metal,'#e4f4ff',2);
      oval(0,-2,108,105,null,'#323b50',2);
      oval(0,0,103,100,null,'#fcffff',2);
      c.save(); c.clip();
      if(peel>0)inside(t,y);
      c.save(); c.beginPath(); c.rect(-110,y,220,218); c.clip();
      c.fillStyle=metal; c.fillRect(-110,-108,220,217);
      // A tinted reflection in the scored metal moves onto the rolled lip.
      dye(0,0,109,108,.53);
      finish(grad(-94,75,78,-83,'#1c214922','#fff0','#fff9','#fff0','#2e344132'));
      for(const r of [36,46,79,86,97]){
        oval(0,0,r,r-2,null,'#5057698a',2);
        oval(0,2,r,r-2,null,'#ffffffc4',2);
      }
      press(0,0,32,'#fcffff','#3c445f',grad(-18,-19,20,14,'#77839f','#edf9ff','#6b7696'));
      c.restore();c.restore();
      // A circular lid rolls up one chord at a time. Once the widest chord
      // is in the roll it stays there, while the unpeeled neck gets narrower.
      const w=103*Math.sqrt(1-(Math.min(0,y)/102)**2);
      if(peel>.01)at(0,y,bend*.13,()=>{
        const h=Math.max(3,Math.min(63,peel*138)+14*bend);
        const roll=4+9*peel;
        c.beginPath();c.moveTo(-w,0);
        c.bezierCurveTo(-w,h*.79,-w*.5,h,0,h);c.bezierCurveTo(w*.5,h,w,h*.79,w,0);
        finish(grad(0,0,0,h,'#586376','#c5d0e1','#f5f9ff','#929ab1','#556071'),'#fcfdff',1.6);
        dye(0,h*.52,106,h*.62,.28);
        for(const off of [3,7]) {
          c.beginPath(); c.ellipse(0,0,Math.max(1,w-off),Math.max(1,h-off),0,0,pi);
          finish(null,'#555e753d',1.5);
        }
        box(-w,-roll,2*w,roll*2,roll*.72,grad(0,-roll,0,roll,'#6a7589','#f3fcff','#eef3f6','#98a5bb','#3a4257'),'#d0dfed',1);
        for(const sign of [-1,1])oval(sign*(w-3),0,3,roll*.82,'#657087','#dfe9fa');
      });
      at(0,ring()+11,bend*.46,()=>{
        box(-19,-48,38,63,15,'#1e24364a');
        box(-22,-51,40,62,15,grad(-15,-44,14,7,'#935a0c','#ffed97','#d68b23','#ffdf70'),'#fff4c8',2);
        oval(-2,-31,13,14,'#515566','#9d5d19',2);
        oval(-2,-29,11,11,metal);
        oval(-2,-1,7,7,metal,'#814e14');
      });
    }
  };
}

function spring(e) {
  const cap=body(0,42,22);
  let launch=false,free=false,closed=true,lift=0;
  let reach=210;
  const tilt=x=>.72*Math.atan(x/170);
  const offset=()=>52*(1-lift);
  function bend(d) {
    // Turn around the point caught on the lid. The tube also moves down
    // during the first pop, independently of the player's hand.
    const turn=tilt(d.x+d.ox)-d.angle;
    cap.x=clamp(d.x+d.ox*cos(turn)-d.oy*sin(turn),-reach,reach);
    cap.angle=tilt(cap.x);
    // A sideways tug lifts the cap clear of the rim. Compression should
    // never lock out lateral movement, even when dragging down diagonally.
    const rim=43-48*clamp(Math.abs(cap.x)/85);
    cap.y=clamp(d.y+offset()+d.oy*cos(turn)+d.ox*sin(turn),-113,rim);
  }
  return {
    key:()=>[cap.x,cap.y-47,0,cap.y-29],
    down(d){
      grip(d,cap);launch=free=false;
      d.angle=cap.angle;d.oy-=offset();
    },
    drag(d) {
      if(closed){
        if(Math.abs(d.x-d.sx)<12){cap.y=42+clamp((d.y-d.sy)*.34,0,6);return;}
        closed=false;e.ready();e.sound('bump',0,.95);
      }
      bend(d);
      e.sound('wrap',cap.x,.47,{progress:clamp((cap.y+61)/100)});
    },
    up(d,vx,vy,tap,ok) {
      launch=ok && (closed || cap.y>-17 && Math.abs(cap.x)<40);
      if(closed){
        if(!ok){cap.y=42;return;}
        closed=false; vx=0;vy=-780;
      }
      if(launch)e.ready();
      if(tap && !launch)cap.vy=440;
      else fling(cap,vx*.55,Math.min(0,vy*.36));
      e.sound('bump',cap.x,launch ? .95 : .52);
    },
    step(dt) {
      if(closed)return;
      lift=clamp(lift+dt*5);
      if(e.hand){bend(e.pointer);return;}
      if(free) {
        cap.vy+=1980*dt;
        cap.vx-=(126*cap.x+17*cap.vx)*dt;
        move(cap,dt,.8);
        if(cap.y<-108){cap.y=-108;cap.vy*=-.39;}
        if(cap.y>=-60) {
          free=false;cap.y=-60;
          cap.vy*=.68; e.sound('bump',cap.x,.75);
        }
      } else {
        const old=cap.y;
        follow(cap,0,-61,186,4.6,dt);
        if(launch && cap.y<-61) {
          launch=false;free=Math.abs(cap.x)<40;e.sound('wrap',cap.x,.96,{reverse:true});
        } else if(old<=-61 && cap.y>-61 && cap.vy>155)e.sound('bump',cap.x,cap.vy/1600);
      }
      if(Math.abs(cap.x)>reach){cap.x=clamp(cap.x,-reach,reach);cap.vx*=-.22;}
      cap.angle=tilt(cap.x);
    },
    shadow:()=>[0,135-offset(),80],
    anchors:()=>[pos(cap),[-48,31],[48,45]].map(([x,y])=>[x,y-offset()]),
    draw({c,piece,grad,oval,line,box,dotPrint,wrapLabel,finish,dye,at}){
      // Leave room for the tilted gold rim on either side of the stage.
      const toy=c.canvas.parentElement,frame=ububallMint.frame;
      const unit=(frame?300:320)/Math.max(1,toy.clientWidth);
      reach=clamp((frame?.w ?? toy.parentElement.clientWidth)*unit/2-100,75,210);
      c.translate(0,-offset());
      const x=free?0:cap.x,y=free?-61:cap.y;
      // Bow the coil up out of the tube and rotate each turn toward the
      // pull. The bottom winding stays horizontal, the top follows the cap.
      const bow=.24*Math.max(0,Math.abs(x)+y-35);
      const lean=Math.atan2(x,Math.max(80,35-y)),end=tilt(x);
      oval(0,35,73,23,'#472240','#ffcf61',6);
      // Seat the first turn inside the mouth even at full extension.
      if(!closed)oval(0,35,49,12,null,'#455474',8);
      if(!closed)for(let j=0;j<8;j++)for(let side=0;side<2;side++){
        const pts=list(20,i=>{
          const u=(j+(i/19+side)/2)/8, a=(side+i/19)*pi;
          const angle=u*end+sin(pi*u)*lean*.73;
          const r=cos(a)*49,h=sin(a)*12,cs=cos(angle),sn=sin(angle);
          return [x*u+r*cs+h*sn,35+(y-35)*u-4*bow*u*(1-u)+r*sn-h*cs];
        });
        line(pts,'#182439',10);line(pts,side?'#8696aa':'#455474',8);
        line(pts.map(([x,y])=>[x,y-1.9]),side?'#fff':'#aeb6c3',3);
      }
      const gold=grad(-75,0,73,0,'#e18416','#ffdf60','#ffb523','#d64d12');
      // The back rim is behind the coil. Only the near half occludes it.
      c.beginPath();c.ellipse(0,35,75,23,0,0,pi);
      c.lineTo(-75,106);c.ellipse(0,106,75,22,0,pi,0,true);c.closePath();finish(gold);
      dye(0,85,78,51,.87);
      finish(grad(-75,0,75,0,'#4a162f9c','#faeada44','#ffffff0a','#460e4899'));
      c.save();c.clip();dotPrint(-73,43,149,86,6);c.restore();
      c.beginPath();c.ellipse(0,35,74,23,0,0,pi);finish(null,'#ffdb68',5);
      wrapLabel(93);
      piece(cap,()=>{
        const rim=grad(-78,0,76,0,'#ad580d','#ffe768','#f4b209','#943404');
        box(-79,-29,158,31,8,rim);
        oval(0,-6,79,17,rim);
        oval(0,-29,79,21,grad(-65,-46,34,-10,'#fff9af','#ffd325','#f69c0b'),'#fff1b4',2);
        oval(0,-29,65,16,'#42213b','#b9690b',2);
        dye(0,-29,67,18,.85);
        finish(grad(-29,-45,21,-13,'#fff6','#fff0','#5d0a3033'));
        at(0,-29,0,()=>{
          for(const s of [-1,1])at(0,0,s*pi/2,()=>{
            line([[0,-8],[0,-46]],'#33203a',11);line([[0,-8],[0,-46]],'#ffe451',6);
            line([[-14,-34],[0,-49],[14,-34]],'#33203a',11);
            line([[-14,-34],[0,-49],[14,-34]],'#ffe451',6);
          });
        },1,.34);
      });
    }
  };
}
module.exports={zipper,tin,can,spring};
