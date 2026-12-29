'use strict';
// Live pack foley. Render one short mono impulse per action so a whole cascade
// of fractures or folds needs just one buffer source and one spatial position.
const { createMasterChain, routePanner } = require('./buses.js');
const random = (a,b) => a + Math.random()*(b-a);
const chains = new WeakMap();

function playFoley(ctx, kind, options) {
  const { wrapper='egg', stage=1, progress=0, reverse, finish, charge=0,
    force=.55, surface, glance=0, scatter=0, radius=90/Math.sqrt(stage || 1), otherRadius } = options;
  const rate=ctx.sampleRate, ms=rate/1000;
  const buffer=ctx.createBuffer(1,Math.ceil(ms*165),rate);
  const samples=buffer.getChannelData(0);
  const level=(.14+.86*force)*random(.91,1.06);
  const pitch=random(.944,1.055)*(.96+.08*force);
  const pace=random(.88,1.09)*(1.19-.36*force);
  // Frequencies in Hz. Times and decay constants in ms. A bend settles
  // quickly, leaving the natural resonance of the material behind.
  function ring(at,hz,decay,amp,bend=0) {
    const start=Math.round(at*ms), length=Math.min(samples.length-start,Math.ceil(6*decay*ms));
    const step=2*Math.PI*hz*pitch/rate;
    if (step>Math.PI*.9) return;
    const fade=Math.exp(-1/(ms*decay)), settle=Math.exp(-3/(ms*decay));
    let phase=0, gain=amp*level;
    for (let i=0; i<length; i++) {
      samples[start+i]+=Math.sin(phase)*gain*Math.min(1,i/(.18*ms));
      phase+=step*(1+bend);
      gain*=fade; bend*=settle;
    }
  }
  // Difference of two low passes. Vary the grain's bandwidth, envelope
  // and onset for a sharp snap, a softer scrape or the flutter of paper.
  function grain(at,hz,decay,amp,attack=.2) {
    const start=Math.round(at*ms), length=Math.min(samples.length-start,Math.ceil(6*decay*ms));
    const w=2*Math.PI*hz*pitch/rate;
    const fast=1-Math.exp(-1.9*w), slow=1-Math.exp(-.42*w);
    const fade=Math.exp(-1/(ms*decay));
    let a=0,b=0,body=0,gain=amp*level*1.25;
    for (let i=0; i<length; i++) {
      const n=Math.random()*2-1;
      a+=fast*(n-a); b+=slow*(n-b);
      body+=fast*(a-b-body);
      samples[start+i]+=body*gain*Math.min(1,i/(attack*ms));
      gain*=fade;
    }
  }
  // Small irregular buckles, fibres or crumbs. Individual events are
  // spread over the stroke, with a different local resonance at each break.
  function crackle(at,span,count,hz,amp) {
    for (let i=0;i<count;i++) {
      const t=at+(i+Math.random())*span*pace/count;
      const f=hz*random(.69,1.42), a=amp*random(.45,1.15);
      grain(t,f,random(.65,3.4),a);
      ring(t,f*.69,random(.7,2.1),a*.24,random(-.23,.34));
    }
  }
  function shell(size,at,amp) {
    // Large curved pieces resonate lower and for longer. The partials of
    // each rigid chip are inharmonic, with a dry, quickly damped top end.
    const f=6600/Math.sqrt(size+2), decay=2.8+Math.min(size,100)*.062;
    ring(at,f,decay,amp*random(.3,.58));
    ring(at,f*1.76,decay*.71,amp*random(.33,.62));
    ring(at,f*2.83,decay*.52,amp*random(.24,.51));
    ring(at,f*4.65,decay*.28,amp*(.17+.25*force));
    grain(at,f*1.5,decay*1.26,amp*1.1);
  }

  if (options.foley) {
    options.foley({ring,grain,crackle,random,force,kind,radius,reverse,progress,options});
  } else if (kind==='slide') {
    grain(0,950+force*1700,45,.28,16);
    grain(random(10,23),540+radius*4,37,.27,13);
    crackle(4,56,5,4200,.053);
  } else if (wrapper==='egg') {
    const split=kind==='crack';
    shell(radius,0,(.38-.16*glance)*(otherRadius ? .74 : 1));
    if (otherRadius) shell(otherRadius,random(.09,.37),.27-.12*glance);
    if (surface==='edge') ring(.4,440,6,.092);
    grain(0,2300+1500*force,2,.63-.31*glance);
    if (glance>.16) grain(.7,2200,7+glance*15,.52*glance,2);
    if (!split) crackle(1,random(7,21),2,3000,.35);
    if (split) {
      const span=Math.min(1,radius/75);
      grain(1,840,11,.85);
      crackle(2,12+span*31,4+Math.round(span*6),3350,.66);
      crackle(25,30+span*40,4,4600,.35);
    }
  } else if (wrapper==='gumball') {
    if (kind==='bump') {
      const hollow=surface==='dome' || surface==='rim';
      const f=hollow ? (surface==='dome' ? 495 : 645) : 1350;
      ring(0,f,hollow ? 9 : 3.2,.19);
      ring(.07,f*1.83,4.2,random(.09,.2));
      ring(.18,f*2.61,2.2,.13);
      ring(.24,f*3.49,2.7,random(.08,.19));
      grain(0,hollow ? 1360 : 3100,2.9,.76);
      grain(.9,f,hollow ? 12 : 5,.63);
    } else {
      const f=reverse ? 685 : 955;
      grain(0,2400,5,.44);
      ring(0,f,4,.17,.08);
      ring(random(9,16),f*.75,3,.16);
      if (finish) ring(17,320,14,.29,1.1);
    }
  } else if (wrapper==='foil') {
    if (kind==='tear') {
      grain(0,2700,17,.46,3);
      crackle(0,46,5+Math.floor(force*6),4700,.87);
    } else {
      const dent=options.depth || 1;
      ring(0,670/Math.sqrt(dent),6,.24,1.7);
      grain(0,3150,3,.78);
      crackle(3,27,5,5200,.74/dent);
    }
  } else if (wrapper==='blob') {
    const merge=surface==='merge', squish=kind==='bump';
    const f=squish ? 154 : 340+progress*125;
    ring(0,f,16,.23,squish ? 1.9 : -.7);
    grain(1,730,14,.55,3);
    // A few stretched bubbles release at different times as the mass moves.
    for (let i=0;i<5;i++) {
      const t=random(2,52)*pace;
      ring(t,random(1150,3550),random(1,3),random(.04,.14),-.54);
      grain(t,2900,2,.29);
    }
    if (merge || finish) {
      ring(random(19,30),560,9,.26,-.75);
      grain(26,2000,4,.36);
    }
  } else if (wrapper==='gift') {
    if (kind==='bump') {
      ring(0,177,14,.32,.38);
      ring(1,398,8,.14);
      grain(0,1050,9,.78);
      grain(13,1950,4,.39);
    } else {
      grain(0,760,34,.75,16);
      grain(14,1250+force*1300,29,.43,11);
      if (force>.72) grain(random(30,46),1850,3,.55);
    }
  } else if (wrapper==='cookie') {
    if (kind==='rustle') {
      grain(0,1650,19,.48,7);
      crackle(4,40,5,3200,.26);
    } else if (kind==='bump') {
      ring(0,5200/Math.sqrt(radius),4.8,.22);
      grain(0,1410,5,.83);
      crackle(2,18,4,3250,.38);
    } else {
      grain(0,680,18,.85,4);
      crackle(0,random(38,93),3+Math.round(progress*6),1900+progress*760,.69);
      if (finish) {
        ring(0,415,7,.31,.43);
        grain(3,1290,16,.61);
        crackle(12,96,14,2150,.61);
      }
    }
  } else if (wrapper==='envelope') {
    if (kind==='splat') {
      ring(0,105,24,.36,1.8);
      grain(0,950,18,.86);
      ring(random(9,19),197,11,.21,1.4);
      crackle(3,41,7,1810,.53);
    } else {
      ring(0,reverse ? 360 : 710,6,.18,reverse ? 1.2 : -.64);
      grain(1,1820,9,.38);
      crackle(2,30,4,1320,.47);
      if (finish) ring(11,285,13,.35,-.72);
    }
  } else if ((wrapper==='booster' || wrapper==='starter') && kind==='bump') {
    const f=surface==='piece' ? 815 : 530;
    ring(0,f,6,.27,-.15);
    ring(.3,f*2.36,3,.18);
    grain(0,1700+force*1300,3,.66);
    grain(1,f,8,.42);
  } else if (wrapper==='starter') {
    if (kind==='rustle') {
      grain(0,1950,32,.54,10);
      crackle(5,34,4,4500,.44);
    } else {
      // The perforations get shorter and brighter near the end of the strip.
      const f=1120+progress*1350;
      for (let i=0;i<4;i++) {
        const at=i*9*pace+random(0,1.6);
        grain(at,f,3,.79);
        ring(at,f*.7,2,.16,.29);
      }
      if (finish) grain(32,870,14,.68);
    }
  } else if (wrapper==='booster') {
    grain(0,reverse ? 1350 : 1750,reverse ? 27 : 13,.55,reverse ? 9 : 1);
    crackle(0,reverse ? 58 : 38,reverse ? 4 : 7,reverse ? 2300 : 3400,reverse ? .42 : .71);
    if (!reverse) ring(1,510+progress*335,6,.17,.6);
  } else { // Thin, springy cellophane
    const f=reverse ? 4200 : 5350;
    crackle(0,options.loose ? 58 : 46,8,f,.58);
    grain(2,f*.53,18,.29);
    if (finish) crackle(32,42,7,3200,.64);
  }
  if (scatter) crackle(3,20,scatter,wrapper==='egg' ? 4200 : 2300,.33);
  if (charge && kind!=='slide') crackle(3,24,2+charge,6600,.063*charge);

  // Very short, diffuse reflections off the playing surface. Keep the
  // initial contact crisp, then let a quieter, duller sound follow it.
  if (kind==='bump' || kind==='crack' || kind==='splat') {
    for (const delay of [random(4,7),random(11,18),random(19,28)]) {
      const lag=Math.round(delay*ms);
      let echo=0;
      for (let i=lag;i<samples.length;i++) {
        echo+=.44*(samples[i-lag]-echo);
        samples[i]+=echo*(1.25/delay);
      }
    }
  }

  // Fade out any long tails. Reuse the game's softening and compression
  // across a burst, letting the normal bus cleanup retire it after silence.
  for (let i=0;i<ms*6;i++) samples[samples.length-1-i]*=i/(ms*6);
  const now=ctx.currentTime;
  let chain=chains.get(ctx);
  if (!chain || now>=chain.until) {
    chain={until:now+.3, master:createMasterChain(ctx,null,.5)};
    chains.set(ctx,chain);
  }
  const source=ctx.createBufferSource();
  source.buffer=buffer;
  const output=routePanner(ctx,chain.master,options);
  source.connect(output);
  source.onended=() => {
    source.disconnect();
    if (output!==chain.master) output.disconnect();
  };
  source.start(now);
}
module.exports = { playFoley };
