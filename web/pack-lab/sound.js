'use strict';
// Small material recipes for the pack engine's damped modes, noise and
// micro-fractures. The Mint and Pack practice share these sounds.
module.exports={
  bubblewrap({kind,reverse,ring,grain,crackle,random}){
    if(kind==='rustle'){grain(0,2400,24,.43,5);crackle(0,64,12,4700,.36);return;}
    const f=random(550,980)*(reverse ? .73 : 1);
    ring(0,f,4,.4,1.2);grain(0,3400,2.4,.92);ring(3,f*.44,7,.23,.66);grain(7,900,4,.39);
  },
  bands({kind,ring,grain,random}){
    const f=random(193,310);
    if(kind==='wrap'){ring(0,f*2,11,.1,-.28);grain(0,780,12,.32);return;}
    ring(0,f,28,.31,1.26);ring(1,f*2.04,15,.15,.98);grain(0,2100,4,.6);
  },
  ice({kind,ring,grain,crackle,radius}){
    if(kind==='slide'){grain(0,3300,22,.43,6);return;}
    const f=kind==='wrap'?1120:1160+8000/radius;
    ring(0,f,13,.21);ring(.7,f*1.45,8,.16);ring(.2,f*2.68,9,.08);
    grain(0,2600,4,.62);crackle(0,34,kind==='wrap'?9:3,4800,.46);
    ring(22,760,10,.12,-.62);
  },
  zipper({ring,grain,reverse,force}){
    for(let i=0;i<3;i++){
      const t=i*(14-6*force);
      ring(t,reverse?660:1010,2,.2,.16);grain(t,2600,2,.68);
    }
    grain(0,1250,15,.4);
  },
  tin({kind,ring,grain}){
    if(kind==='slide'){grain(0,1380,23,.37,6);ring(1,444,11,.054);return;}
    ring(0,388,22,.25);ring(0,844,27,.18);ring(.6,2110,18,.08);grain(0,1400,8,.78);
  },
  yarn({kind,ring,grain}){
    if(kind==='bump')ring(0,126,13,.28,.45);
    grain(1,650,21,.61,4);grain(6,1650,16,.34,6);
  },
  can({kind,ring,grain,crackle,progress}){
    if(kind==='tear'){crackle(0,42,8,3900,.66);ring(0,550+progress*320,13,.13,-.2);}
    else {ring(0,890,26,.18);ring(0,1483,16,.16);ring(12,710,18,.13);grain(0,3100,3,.62);}
  },
  stickers({kind,grain,ring,crackle,progress}){
    if(kind==='bump'){grain(0,700,9,.71);ring(1,161,10,.22,.36);}
    else{crackle(0,39,12,1430+progress*1800,.62);grain(7,1250,13,.35);}
  },
  bag({kind,ring,grain}){
    if(kind==='bump'){ring(0,980,10,.18);ring(0,1870,5,.1);}
    grain(0,720,25,.61,8);grain(11,2700,17,.28,9);
  },
  chocolate({kind,ring,grain,crackle,radius}){
    const f=4800/Math.sqrt(radius);
    ring(0,f*.56,6,.26);ring(1,f*1.6,3,.13);
    grain(0,1380,5,.83);
    if(kind==='wrap')crackle(1,38,7,2520,.62);
  },
  vacuum({kind,ring,grain,crackle}){
    if(kind==='tear'){grain(0,3400,26,.44,8);crackle(2,22,6,3500,.51);}
    else {ring(0,246,21,.2,kind==='bump'?1.45:-.63);grain(0,740,17,.32);}
  },
  spring({kind,progress,reverse,ring,grain}){
    const f=kind==='bump'?266:345+progress*384;
    for(const k of [1,1.28,2.7]){
      ring(0,f*k,23,.15/k,reverse?1.8:-.58);ring(33,f*k*.75,17,.086/k,.8);
    }
    grain(0,2300,4,.58);
  },
  orange({kind,grain,ring,crackle}){
    grain(0,830,15,.56);crackle(1,55,10,2180,.55);
    if(kind!=='tear')ring(2,260,14,.25,1.2);
  },
  ferro({force,ring,grain,random}){
    grain(0,570,23,.46,4);ring(0,124+force*97,23,.16,-.61);
    for(let i=0;i<3;i++)ring(random(1,35),random(780,1670),4,.083,-.65);
  },
  bubbles({kind,ring,grain,radius}){
    const f=4300/Math.sqrt(radius);
    ring(0,f,12,.26,kind==='bump'?-.38:.92);ring(5,f*1.46,9,.1,-.61);
    grain(0,2200,3,.34);
  },
  pucks({kind,ring,grain,crackle,options:{surface}}){
    if(surface==='net') {grain(0,810,19,.58);ring(0,148,12,.24);return;}
    ring(0,256,13,.32);ring(.5,515,9,.17);grain(0,936,5,.84);
    if(surface==='post') {ring(.4,1260,32,.28);ring(.6,3064,21,.11);}
    else if(surface==='wall') {ring(1,171,22,.28);grain(3,450,12,.48);}
    else ring(1,1920,4,.13);
    if(kind==='wrap')crackle(0,32,6,4200,.46);
  },
  scratch({kind,force,ring,grain,crackle,random}){
    if(kind==='slide'){
      grain(0,1150+force*1300,23,.52,3);
      crackle(1,38,5+Math.round(force*7),random(3200,4600),.24);
    }else if(kind==='rustle'){
      grain(0,770,22,.46,6);
    }else{
      ring(0,245,9,.21);grain(0,1350,5,.7);
      if(force>.6)ring(4,1540,12,.12);
      if(kind==='wrap')crackle(0,76,18,3200,.44);
    }
  },
  peanuts({kind,ring,grain,crackle,random}){
    if(kind==='tear'){grain(1,1250,17,.68);crackle(0,34,7,2100,.52);return;}
    grain(0,1670,12,.42);crackle(1,38,6,3240,.29);
    if(kind==='rustle')ring(4,random(1540,1970),9,.078,-.47);
  }
};
