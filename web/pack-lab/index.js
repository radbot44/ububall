'use strict';
// Each preview owns its physics. The Mint deals a subset of these wrappers.
const {artist,clamp,mix,sin,cos,pi,len,loadSkaters}=require('./common.js');
const voices=require('./sound.js');
const {stickers,orange,dealStickers}=require('./peel.js');
const makers={...require('./flex.js'),...require('./pull.js'),...require('./pieces.js'),stickers,orange,...require('./fluid.js'),
  scratch:require('./scratch.js')};
const rule=(name,action,hint,play)=>({name,action,hint,play});
const rules={
  bubblewrap:rule('Bubble wrap','Pop it','Tap or swipe across the bubbles','Swipe up to flip the sheet'),
  bands:rule('Rubber band ball','Stretch','Pull a band off the ball','Keep plucking or flick a loose band'),
  ice:rule('Ice block','Chip it','Rub the ice or tap to chip it','Flick the cubes through the puddle'),
  zipper:rule('Zipper pouch','Unzip','Slide the zip to the right','Slide left to zip it back up'),
  tin:rule('Magnetic tin','Slide it','Slide the lid off the tin','Flick the lid or slide it back'),
  yarn:rule('Ball of yarn','Unwind','Pull the loose end away','Bring the end back to wind it up'),
  can:rule('Pull-tab can','Peel it','Pull the ring down','Bend the lid or flick the ring'),
  stickers:rule('Sticker sheet','Peel it','Peel the stickers off the sheet','Drag and stick them anywhere'),
  bag:rule('Drawstring bag','Open it','Spread the top of the bag','Pull a bead to cinch it shut'),
  chocolate:rule('Chocolate bar','Snap it','Tap to snap or drag to bump','Drag, tap to split or hold to stack'),
  vacuum:rule('Vacuum pack','Inflate','Pull the sealed edges apart','Push the air around under the film'),
  spring:rule('Spring tube','Pop it','Press or pull the lid to pop it open','Pull sideways or push down and let go'),
  orange:rule('Clementine','Peel it','Peel the skin outward in strips','Pull slices apart or press them together'),
  ferro:rule('Ferrofluid','Unlock','Swipe over the five colored locks','Draw out spikes or gather the drops'),
  bubbles:rule('Soap bubbles','Pop it','Tap to pop or pull bubbles apart','Push together to merge or tap to pop'),
  pucks:rule('Frozen pucks','Flick it','Flick pucks off the frozen stack','Bank a puck off the boards'),
  peanuts:rule('Packing peanuts','Open it','Pull the box flaps apart','Toss the peanuts around'),
  scratch:rule('Scratch-off ticket','Scratch it','Rub each face back and forth','Scratch or sweep the flakes')
};

function createModel(id,charge,hints,design,rinkView) {
  const rule=rules[id];
  const colors=hints.map(hint=>hint.background);
  let api, drag, stroke, active=false, clock=0, lastSound=-1, lastHit=-1, tool;
  function sound(kind,px=0,force=.58,details={}) {
    const now=performance.now()/1000;
    const impact=kind==='bump';
    if(!api || now-(impact ? lastHit : lastSound)<(impact ? .042 : .031)) return;
    if(impact) lastHit=now;
    else lastSound=now;
    api.feedback(kind,1,clamp(force),{x:px,foley:voices[id],...details});
  }
  function ready(value=true) {
    if(value!==active) {
      active=value; api.ready(value);
      if(value) api.g.hit=performance.now();
    }
  }
  function prompt(action,hint) {
    if(!api)return;
    api.g.action=action; api.g.hint=hint; api.update();
  }
  const env={sound,ready,charge,colors,prompt,rinkView,get open(){return active;},get hand(){return drag?.b;},
    get pointer(){return drag;},get time(){return clock;}};
  const model=makers[id](env,design);
  function down(d) {
    drag=d; d.sx=d.x; d.sy=d.y;
    model.down?.(d);
    api.g.hit=performance.now();
  }
  function move(d,dx,dy) {
    model.drag?.(d,dx,dy);
  }
  function up(d,vx,vy,tap,commit) {
    drag=null;
    model.up?.(d,vx,vy,tap,commit);
  }
  // The orange key performs a real stroke through the same input and release
  // code. Each toy picks its next target from its current physical state.
  function advance(dt) {
    if(!stroke) return;
    const s=stroke,d=s.d, t=clamp(s.t+=dt/.172), f=t*t*(3-2*t);
    const u=mix(d.sx,s.tx,f),v=mix(d.sy,s.ty,f)+sin(pi*t)*s.bow;
    const dx=u-d.x,dy=v-d.y;
    d.vx=dx/dt; d.vy=dy/dt; d.travel+=len(dx,dy);
    d.x=api.g.x=u; d.y=api.g.y=v;
    if(dx||dy) move(d,dx,dy);
    if(t>=1) {
      stroke=null;
      up(d,s.vx,s.vy,d.travel<5,true);
    }
  }
  function press(reduced) {
    if(stroke) advance(.18);
    if(active) return;
    const [sx,sy,tx=sx,ty=sy,vx=0,vy=0,bow=0]=model.key();
    const d={x:sx,y:sy,travel:0,vx:0,vy:0,key:true};
    stroke={d,tx,ty,t:0,bow,vx,vy};
    api.g.x=sx; api.g.y=sy;
    down(d);
    if(reduced){
      for(let i=0;i<84;i++)step(1/120);
      model.settle?.();
    }
  }
  function step(dt) {
    clock+=dt; advance(dt); model.step?.(dt);
  }
  return {
    id,rule,hints,press,step,
    reveal() {
      api.feedback('wrap',1,.86,{foley:voices[id],progress:1,radius:27,reverse:true});
    },
    connect(options) {
      api=options;
      if(!model.second) return;
      const {surface,position}=api;
      let other;
      surface.addEventListener('pointerdown',ev=>{
        if(ev.isPrimary || !api.g.drag || other!=null) return;
        api.g.extra=other=ev.pointerId; surface.setPointerCapture(other); model.second(position(ev));
      },api.options);
      surface.addEventListener('pointermove',ev=>{
        if(ev.pointerId===other) model.second(position(ev));
      },api.options);
      surface.addEventListener('lostpointercapture',ev=>{
        if(ev.pointerId===other){ api.g.extra=other=null; model.second(null); api.idle(); }
      },api.options);
    },
    down(d) { if(stroke) advance(.18); down(d); },
    drag:move,up,
    draw(c,time,power,arc,release,candy,hintColors) {
      tool ||= artist(c,hintColors,(i,x,y,r,a=0)=>candy(x,y,colors[i],a,r,i,true));
      c.lineCap=c.lineJoin='round';
      const {oval,radial,at}=tool;
      tool.exit=release;
      c.globalAlpha*=1-release*release;
      const [x,y,width]=model.shadow?.() || [0,135,110];
      if(id!=='pucks')oval(x,y,width,width/11,radial(x,y,width,'#05051c66','#08082000'));
      // Out on the rink each puck carries its own charge on the rim.
      const charged=power && !(id==='pucks' && active);
      if(charged)oval(0,0,156,156,radial(0,0,156,'#409aff12','#1485ff6c','#2782ff00'));
      c.save();
      at(0,release*release*132-55*sin(release*pi),release*.24,()=>model.draw(tool,time),1+sin(pi*release)*.11);
      c.restore();
      if(charged && release<.8) {
        const pts=model.anchors?.() || [[-78,-54],[78,-50],[51,73],[-70,65]];
        if(pts.length>1) {
          const start=Math.floor(time/200)%pts.length;
          for(let i=0;i<Math.ceil(power/2);i++) {
            const a=pts[(start+i)%pts.length],b=pts[(start+i+1)%pts.length];
            arc(...a,...b,i);
          }
        }
      }
      if(release>0) {
        for(let i=0;i<16;i++) {
          const a=i*2.4, r=release*(126+i%5*30);
          at(cos(a)*r,sin(a)*r+release*release*72,a+release*5,()=>{
            tool.box(-6,-2,12,4,2,i%2 ? '#ffad49' : power ? '#96efff' : '#fff2b0');
          });
        }
      }
    }
  };
}
module.exports={rules,createModel,dealStickers,loadSkaters};
