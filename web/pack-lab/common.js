'use strict';
const {body,move,bounds,collide,stringStep}=createPackToy.physics;
const {printFace,candyFace,player,press:stamp,looks}=createPackScene.art;
// Use the Standard rink for Frozen pucks and the match catalog for Super art.
const constants=require('../../shared/physics/constants.js').build({
  rink:require('../ububall-rink.js').STANDARD_SHOWN,tuning:{},ballFriction:85,ubuFriction:1
});
const skaters={};
const mark=new Image();
mark.src='assets/uburoom-oomark-brand.svg';
let artwork;
function loadSkaters(){
  return artwork ||= Promise.all(constants.SUPERS.map(async ({key,icon})=>{
    const img=new Image();
    img.src=icon;
    try {await img.decode();skaters[key]=img;} catch { /* Keep the printed face on a missing decal. */ }
  }));
}
const pi=Math.PI, tau=2*pi, cos=Math.cos, sin=Math.sin, len=Math.hypot;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const mix=(a,b,t)=>a+(b-a)*t;
const dist=(a,b)=>len(a.x-b.x,a.y-b.y);
const nearest=(list,p)=>list.reduce((a,b)=>!a||dist(b,p)<dist(a,p) ? b : a,null);
const list=(n,make)=>Array.from({length:n},(_,i)=>make(i));
const polar=(a,r)=>[cos(a)*r,sin(a)*r];
const pos=b=>[b.x,b.y];
const seed=n=>{const x=sin(n*137.29+1.717)*15198.414; return x-Math.floor(x);};
const steel=['#677082','#eff6ff','#969fb0','#fcffff','#a6b3c2','#505767'];
function follow(b,x,y,k,drag,dt) {
  b.vx+=(x-b.x)*k*dt; b.vy+=(y-b.y)*k*dt;
  move(b,dt,drag);
}
function grip(d,b) {
  d.b=b; d.ox=b.x-d.x; d.oy=b.y-d.y;
  b.vx=b.vy=b.spin=0;
}
function pull(d,limitX=152,limitY=146) {
  const b=d.b;
  b.x=clamp(d.x+d.ox,-limitX,limitX); b.y=clamp(d.y+d.oy,-limitY,limitY);
  b.vx=d.vx; b.vy=d.vy;
}
function fling(b,vx,vy,spin=0) {
  b.vx=clamp(vx,-1450,1450); b.vy=clamp(vy,-1450,1450); b.spin=spin;
}
// Resolve one pile per fixed step. Give the sound engine the loudest
// normal impulse, including the size and position of the contact.
function pile(e,parts,hand,dt,friction=2,bounce=.78,w=159,h=146,overlap=0) {
  let hit=0, loud;
  for (const b of parts) {
    if (b!==hand) move(b,dt,friction);
    else { b.vx*=Math.exp(-dt*14); b.vy*=Math.exp(-dt*14); }
  }
  for(let pass=0;pass<2;pass++) for(let i=0;i<parts.length;i++) {
    const a=parts[i];
    for(let j=0;j<i;j++) {
      const v=collide(a,parts[j],hand,bounce,overlap);
      if(v>hit){hit=v;loud=a;}
    }
    const v=bounds(a,w,h,bounce);
    if(v>hit){hit=v;loud=a;}
  }
  if(hit>70) e.sound('bump',loud.x,clamp(hit/880),{radius:loud.r});
}
// Print the complete label once, then project the ink and its edging
// together. Working on an integer grid here keeps rotated strips seamless.
const labels={};
function curvedLabel(sewn){
  const img=document.querySelector('header img');
  if(!img?.naturalWidth)return;
  const scale=4, radius=sewn?99:75, depth=sewn?26:23;
  const w=sewn?160:128, h=sewn?64:48, width=sewn?132:108;
  const flat=document.createElement('canvas');
  flat.width=w*scale;flat.height=h*scale;
  const g=flat.getContext('2d');
  g.setTransform(scale,0,0,scale,flat.width/2,flat.height/2);
  g.fillStyle=sewn?'#171932':'#151629';
  g.beginPath();g.roundRect(2-w/2,2-h/2,w-4,h-4,12);g.fill();
  if(sewn){
    g.setLineDash([2,3]);
    g.beginPath();g.roundRect(6-w/2,6-h/2,w-12,h-12,8);
  }
  g.lineWidth=sewn?1.2:1.6;g.strokeStyle=sewn?'#ffe5ab':'#ffeea4';g.stroke();
  const height=width*img.naturalHeight/img.naturalWidth;
  g.drawImage(img,-width/2,-height/2,width,height);

  const arc=w/(2*radius), half=radius*sin(arc), rise=depth*(1-cos(arc));
  const plate=document.createElement('canvas');
  plate.width=Math.round(2*half*scale);
  plate.height=Math.ceil((h+rise)*scale);
  const p=plate.getContext('2d');
  // A line at constant height on a cylinder follows the ellipse of the
  // rim. The distance around its surface is proportional to the angle.
  for(let x=0;x<plate.width;x++){
    const angle=Math.asin((2*x/plate.width-1)*sin(arc));
    const next=Math.asin((2*(x+1)/plate.width-1)*sin(arc));
    const source=flat.width/2+angle*radius*scale;
    const y=depth*(cos((angle+next)/2)-cos(arc))*scale;
    p.drawImage(flat,source,0,(next-angle)*radius*scale,flat.height,x,y,1,flat.height);
  }
  p.globalCompositeOperation='source-atop';
  const light=p.createLinearGradient(0,0,plate.width,0);
  light.addColorStop(0,'#06072255');light.addColorStop(.32,'#fff4cd22');
  light.addColorStop(.6,'#ffffff00');light.addColorStop(1,'#09091e61');
  p.fillStyle=light;p.fillRect(0,0,plate.width,plate.height);
  return {plate,scale,top:-rise-h/2};
}

function artist(c,hintColors,token) {
  // Use the foil's five blended backgrounds as a material, under the
  // highlights and folds. Cache one swatch per wrapper, only on demand.
  let swatch;
  function dye(x,y,rx,ry,opacity=1) {
    if(!swatch){
      swatch=document.createElement('canvas');
      const side=c.canvas.width<300 ? 128 : 432;
      swatch.width=swatch.height=side;
      const g=swatch.getContext('2d');
      g.setTransform(side/270,0,0,side/270,side/2,side/2);
      // Space the pools out so all five read through seams and labels.
      hintColors(g,74,94);
    }
    // Clip to the current path. The origin and half-extents describe the
    // *whole* material, even when painting a single cutout or detached chip.
    c.save();c.clip();c.globalAlpha*=opacity;
    c.drawImage(swatch,x-rx,y-ry,rx*2,ry*2);
    c.restore();
  }
  const gradient=(g,colors)=>{
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
    return g;
  };
  const grad=(x,y,u,v,...colors)=>gradient(c.createLinearGradient(x,y,u,v),colors);
  const radial=(x,y,r,...colors)=>gradient(c.createRadialGradient(x,y,0,x,y,r),colors);
  const finish=(fill,stroke,width=1)=>{
    if(fill){ c.fillStyle=fill; c.fill(); }
    if(stroke){ c.strokeStyle=stroke; c.lineWidth=width; c.stroke(); }
  };
  const oval=(x,y,rx,ry,...paint)=>{
    c.beginPath(); c.ellipse(x,y,Math.max(.01,rx),Math.max(.01,ry),0,0,tau); finish(...paint);
  };
  const box=(x,y,w,h,r,...paint)=>{
    c.beginPath(); c.roundRect(x,y,w,h,r); finish(...paint);
  };
  const trace=pts=>{
    c.beginPath(); c.moveTo(...pts[0]);
    for(let i=1;i<pts.length;i++) c.lineTo(...pts[i]);
  };
  const poly=(pts,...paint)=>{trace(pts);c.closePath();finish(...paint);};
  const line=(pts,color,w=1)=>{trace(pts);finish(null,color,w);};
  const at=(x,y,a,fn,sx=1,sy=sx)=>{
    c.save(); c.translate(x,y); c.rotate(a); c.scale(sx,sy); fn(); c.restore();
  };
  const bead=(x,y,r,color)=>{
    oval(x+1,y+r*.19,r,r,'#0a0d2444');
    oval(x,y,r,r,radial(x-r*.35,y-r*.48,r*1.52,'#fff',color,color,'#22213b'));
    oval(x-r*.36,y-r*.51,r*.29,r*.16,'#ffffffad');
  };
  const thread=(pts,color,size)=>{
    line(pts.map(([x,y])=>[x,y+size*.21]),'#12142973',size+1);
    line(pts,color,size); line(pts.map(([x,y])=>[x,y-size*.23]),'#ffffff62',size*.21);
  };
  const dotPrint=(x,y,w,h,step=6)=>at(x,y,0,()=>ububallMould.halftone(c,w,h,step/12.5,ububallMould.DOTS));
  const face=(...args)=>printFace(c,...args);
  const candy=(...args)=>candyFace(c,...args);
  const badge=(...args)=>player(c,...args);
  const decal=(name,x,y,size)=>{
    const img=skaters[name];
    if(img)c.drawImage(img,x-size/2,y-size/2,size,size);
    else face(x,y,size*.43);
  };
  const press=(...args)=>stamp(c,...args);
  const logo=(x,y,w)=>{
    const img=document.querySelector('header img');
    if(img?.naturalWidth) c.drawImage(img,x-w/2,y-w*.15,w,w*img.naturalHeight/img.naturalWidth);
  };
  let cloth, lastGap;
  function wrapLabel(y,gap){
    const sewn=gap!==undefined;
    const label=labels[sewn] ||= curvedLabel(sewn);
    if(!label)return;
    const {plate,scale,top}=label;
    let surface=plate;
    if(sewn){
      if(!cloth){
        cloth=document.createElement('canvas');
        cloth.width=Math.ceil(plate.width*1.16);cloth.height=plate.height;
      }
      // The neck of the bag spreads much farther than the filled base.
      // Gather the upper stitches more tightly than the lower ones.
      if(lastGap!==gap){
        const g=cloth.getContext('2d');
        g.clearRect(0,0,cloth.width,cloth.height);
        for(let j=0;j<cloth.height;j++){
          const v=j/cloth.height;
          const w=plate.width*mix(.72+.39*gap,1.01+.06*gap,v);
          g.drawImage(plate,0,j,plate.width,1,(cloth.width-w)/2,j,w,1);
        }
        lastGap=gap;
      }
      surface=cloth;
    }
    const w=surface.width/scale;
    c.drawImage(surface,-w/2,y+top,w,surface.height/scale);
  }
  // The ticket's scratcher also appears as a die-cut sticker.
  const puck=()=>{
    oval(0,3,23,23,'#080b17','#111323',1.1);
    oval(0,0,23,23,grad(-17,-16,16,17,'#525b72','#171a2b','#0a0c16'),'#8d97ab',1.2);
    oval(0,0,19,19,null,'#afb7ca',.7);
    if(mark.naturalWidth)c.drawImage(mark,-15,-15,30,30);
  };
  // On reveal, follow each piece's last throw out of the play area.
  // Everything stays in the same coordinates for the handoff to the fan.
  function piece(b,draw,s=1) {
    if(!tool.exit){at(b.x,b.y,b.angle,draw,s);return;}
    const t=tool.exit, a=Math.atan2(b.y,b.x);
    const x=b.x+t*(cos(a)*255+clamp(b.vx,-600,600)*.16);
    const y=b.y+t*(sin(a)*217+clamp(b.vy,-600,600)*.16)-t*74;
    at(x,y,b.angle+t*(2*sin(a)+b.spin*.2),draw,s);
  }
  const tool={c,dye,token,grad,radial,finish,oval,box,trace,poly,line,at,bead,thread,dotPrint,logo,wrapLabel,piece,
    face,candy,badge,press,decal,puck,looks,exit:0};
  return tool;
}
module.exports={body,move,bounds,collide,stringStep,pi,tau,cos,sin,len,clamp,mix,dist,nearest,list,polar,pos,seed,steel,follow,grip,pull,fling,pile,artist,
  constants,skaters,loadSkaters,mark};
