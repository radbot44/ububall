/* DNA-Based Appearance Rarity Scoring. See docs/rarity.md. */
(function(root) {
  'use strict';
  const STIRLING = [0, 1, 15, 25, 10, 1];

  function surprise(p) {
    return -Math.log2(p);
  }

  function tailProbability(v) {
    if (!Number.isInteger(v) || v < 0 || v > 1023) {
      throw new RangeError('Geometry value must be an integer from 0 to 1023.');
    }
    const t = Math.abs((v - 511) / (v <= 511 ? 511 : 512));
    const left = Math.floor(511 - 511 * t + 1e-10) + 1;
    const right = 1024 - Math.max(512, Math.ceil(511 + 512 * t - 1e-10));
    return (left + right) / 1024;
  }

  // 1,001 empirical quantile thresholds (0.0% to 100.0% in steps of 0.1%) calibrated from 1,000,000 random DNA samples.
  const TABLE = [4.188177,5.009528,5.183315,5.300397,5.388446,5.463794,5.527937,5.588305,5.639475,5.685626,5.731262,5.772289,5.814194,5.851555,5.887096,5.919667,5.952445,5.983378,6.014563,6.043894,6.070024,6.096131,6.123765,6.149898,6.176169,6.201581,6.225112,6.248178,6.270404,6.292793,6.31515,6.336996,6.357455,6.377593,6.397808,6.418963,6.439765,6.459472,6.478149,6.497086,6.516193,6.533773,6.551283,6.568761,6.586414,6.603904,6.620668,6.637329,6.654473,6.670993,6.688506,6.70525,6.721651,6.738588,6.754504,6.771381,6.786274,6.802114,6.817367,6.831916,6.847199,6.862295,6.87755,6.892044,6.907151,6.921514,6.935905,6.950426,6.964976,6.979303,6.993694,7.007359,7.021369,7.034353,7.048854,7.062424,7.075585,7.08902,7.101704,7.115127,7.128884,7.141932,7.155448,7.167701,7.180735,7.19385,7.206858,7.219203,7.232781,7.244694,7.257082,7.269824,7.282448,7.295091,7.307019,7.318747,7.330756,7.343156,7.356034,7.367462,7.379255,7.391565,7.403747,7.41563,7.427733,7.440467,7.452466,7.464526,7.476264,7.488371,7.49943,7.511393,7.523383,7.535216,7.547479,7.55893,7.57065,7.582035,7.593879,7.605564,7.617529,7.628877,7.639472,7.651274,7.662827,7.673918,7.685522,7.697125,7.708667,7.720478,7.731917,7.743045,7.754167,7.766005,7.777291,7.788184,7.799578,7.811118,7.82272,7.834253,7.845696,7.856706,7.868759,7.880074,7.89161,7.903457,7.91484,7.926381,7.9375,7.94915,7.960742,7.971989,7.98307,7.99429,8.005373,8.015999,8.027197,8.03884,8.04971,8.06041,8.071736,8.083055,8.094513,8.105524,8.116828,8.128262,8.139744,8.150856,8.162207,8.173604,8.184837,8.195975,8.207157,8.218457,8.229572,8.240673,8.252036,8.263467,8.274813,8.286224,8.297568,8.308334,8.319605,8.331089,8.342491,8.354635,8.365621,8.377115,8.388125,8.399944,8.411543,8.423452,8.434831,8.446645,8.45833,8.469862,8.481374,8.493828,8.505497,8.517306,8.529762,8.541166,8.553003,8.564155,8.576115,8.588332,8.600435,8.61259,8.624655,8.637004,8.648974,8.661085,8.673823,8.685802,8.697243,8.708814,8.720941,8.731945,8.744069,8.756061,8.767368,8.779572,8.791329,8.802762,8.814493,8.826866,8.839425,8.852127,8.863756,8.876386,8.888411,8.900238,8.912323,8.924291,8.937132,8.949413,8.961546,8.973846,8.986787,8.99862,9.011005,9.023697,9.036298,9.048521,9.061521,9.073297,9.085563,9.097971,9.110375,9.123111,9.135931,9.149228,9.162572,9.175228,9.188425,9.200722,9.213472,9.225657,9.239062,9.252914,9.266361,9.279217,9.291455,9.304752,9.316837,9.330055,9.34269,9.356018,9.368414,9.381584,9.394287,9.407354,9.420609,9.434147,9.447094,9.460487,9.473024,9.485755,9.500178,9.512883,9.526888,9.540831,9.553671,9.566667,9.578668,9.592235,9.605838,9.618881,9.632372,9.646202,9.659304,9.67251,9.685928,9.698748,9.712029,9.725619,9.738976,9.751639,9.765106,9.77818,9.790859,9.804833,9.818244,9.831407,9.845197,9.859513,9.872727,9.885865,9.899456,9.913035,9.926131,9.93914,9.952599,9.9667,9.980248,9.993386,10.006068,10.020045,10.032535,10.045572,10.05865,10.071969,10.085313,10.098637,10.112531,10.125554,10.138612,10.151609,10.164875,10.177903,10.191737,10.204795,10.217713,10.230591,10.243823,10.257403,10.27007,10.283154,10.296361,10.30951,10.322168,10.334698,10.347265,10.359971,10.372737,10.385354,10.398341,10.410888,10.423197,10.436785,10.448705,10.461527,10.474382,10.486747,10.499724,10.511971,10.52512,10.538127,10.550672,10.563114,10.576603,10.588744,10.601887,10.614653,10.627683,10.640461,10.653033,10.665505,10.677757,10.690149,10.702272,10.715126,10.727568,10.738965,10.751224,10.764353,10.777066,10.790136,10.802148,10.814513,10.826789,10.839372,10.850916,10.863763,10.876069,10.88832,10.900991,10.913451,10.926042,10.938387,10.951107,10.9632,10.975372,10.987382,10.999313,11.012242,11.024325,11.036067,11.048429,11.060161,11.072383,11.084549,11.096915,11.109646,11.121904,11.133961,11.146261,11.157418,11.169526,11.181038,11.192752,11.204849,11.215991,11.22709,11.238884,11.25043,11.261943,11.274142,11.286021,11.297919,11.30953,11.321679,11.333549,11.345247,11.356915,11.368863,11.380401,11.392062,11.403643,11.415137,11.426091,11.437592,11.449006,11.461116,11.472749,11.484428,11.495981,11.507733,11.519057,11.530203,11.542035,11.554601,11.566193,11.577269,11.589145,11.600105,11.611854,11.623747,11.635599,11.647864,11.658752,11.670488,11.681956,11.692744,11.704438,11.715903,11.727608,11.740144,11.752157,11.764042,11.775827,11.787338,11.798669,11.810245,11.821816,11.833222,11.845282,11.85731,11.868813,11.880127,11.8923,11.903973,11.915893,11.927382,11.93863,11.950242,11.961772,11.974346,11.985406,11.997223,12.008482,12.020088,12.031464,12.043275,12.05509,12.066102,12.077197,12.08837,12.099233,12.111018,12.122874,12.134132,12.145358,12.157114,12.169342,12.181058,12.192576,12.203725,12.215665,12.227888,12.239134,12.251375,12.263031,12.275118,12.287149,12.298787,12.310371,12.321991,12.333186,12.34438,12.356604,12.367766,12.379265,12.391256,12.403911,12.41544,12.427551,12.439369,12.451269,12.463325,12.475313,12.487471,12.499469,12.511479,12.524177,12.536556,12.548287,12.560259,12.572048,12.584268,12.596233,12.608634,12.621129,12.633053,12.644983,12.656972,12.66921,12.681499,12.694764,12.707244,12.720334,12.733166,12.746374,12.759028,12.772065,12.784018,12.796105,12.808687,12.822018,12.834338,12.84696,12.85891,12.871674,12.885261,12.89768,12.91042,12.924011,12.937299,12.95055,12.964024,12.977186,12.990201,13.003285,13.01638,13.029177,13.042537,13.055635,13.06898,13.082066,13.095188,13.108619,13.122887,13.136151,13.150406,13.164566,13.178734,13.192297,13.20615,13.219043,13.232847,13.246504,13.259987,13.273565,13.287832,13.301444,13.314633,13.327844,13.341039,13.355434,13.369897,13.383901,13.39815,13.411691,13.425212,13.439912,13.454207,13.468436,13.482933,13.496933,13.51113,13.526295,13.541096,13.555625,13.57114,13.586962,13.60194,13.616854,13.632488,13.646653,13.661644,13.677772,13.693244,13.708368,13.723521,13.738853,13.754308,13.769266,13.784375,13.799742,13.815272,13.830589,13.845834,13.862193,13.877016,13.893215,13.909622,13.925282,13.940299,13.957227,13.974035,13.990345,14.006954,14.023736,14.041353,14.057514,14.074026,14.090798,14.107568,14.124677,14.141725,14.158144,14.174625,14.191621,14.20814,14.225463,14.242167,14.259375,14.277316,14.295122,14.312821,14.330869,14.349887,14.368437,14.385803,14.403759,14.422255,14.441161,14.459298,14.477831,14.496102,14.513964,14.532528,14.551516,14.570958,14.589002,14.608471,14.629053,14.647522,14.666282,14.68528,14.703897,14.722995,14.742949,14.762416,14.781565,14.800146,14.819633,14.839729,14.858601,14.878507,14.898963,14.919408,14.939891,14.960761,14.98084,15.001336,15.022955,15.0441,15.066553,15.087485,15.107997,15.128595,15.150529,15.17134,15.192683,15.214344,15.2358,15.257701,15.279554,15.301028,15.323317,15.345305,15.367021,15.389773,15.411424,15.434188,15.455821,15.477433,15.499189,15.521762,15.544473,15.567061,15.589256,15.612068,15.635116,15.657909,15.681166,15.705676,15.729309,15.752482,15.775429,15.798332,15.822575,15.847242,15.870917,15.894986,15.918738,15.942271,15.966482,15.989626,16.013295,16.038268,16.062483,16.087409,16.113197,16.137491,16.163654,16.189149,16.213531,16.236392,16.260639,16.286314,16.312121,16.337326,16.361791,16.386106,16.410705,16.436284,16.463194,16.489825,16.516832,16.541746,16.568552,16.594819,16.622475,16.649475,16.677243,16.702773,16.728494,16.754786,16.782042,16.809836,16.83699,16.864072,16.891294,16.916788,16.945041,16.973332,17.000147,17.028135,17.056267,17.085974,17.112806,17.14152,17.17054,17.199667,17.230347,17.258891,17.28768,17.316488,17.346131,17.374744,17.404047,17.434331,17.463632,17.493926,17.522783,17.552706,17.581648,17.609322,17.638846,17.667823,17.696706,17.728125,17.756887,17.786981,17.816973,17.847221,17.8768,17.908307,17.938704,17.969396,18.00034,18.032463,18.064524,18.097783,18.128829,18.161163,18.194628,18.226855,18.258991,18.29155,18.325024,18.358359,18.390212,18.424216,18.459341,18.493044,18.525847,18.560109,18.59326,18.628395,18.663058,18.69727,18.731567,18.768036,18.803091,18.838858,18.873651,18.909817,18.94544,18.981355,19.017415,19.052525,19.086731,19.124227,19.161129,19.197052,19.232866,19.269897,19.308078,19.343443,19.382311,19.420979,19.459321,19.498456,19.537912,19.576732,19.614968,19.654076,19.69208,19.730393,19.770148,19.811034,19.852281,19.894424,19.935113,19.977346,20.020444,20.05876,20.100097,20.143414,20.186246,20.230491,20.275215,20.319218,20.365947,20.409794,20.451645,20.495355,20.539611,20.586837,20.628661,20.675158,20.725254,20.771267,20.817581,20.863709,20.907073,20.95346,21.000693,21.048476,21.096271,21.145822,21.197851,21.247368,21.296783,21.347456,21.396987,21.449598,21.504492,21.554162,21.605271,21.656943,21.710444,21.763071,21.818033,21.86826,21.921829,21.975162,22.031511,22.086295,22.143212,22.19559,22.251301,22.308994,22.366517,22.424639,22.48306,22.54053,22.597526,22.654456,22.715107,22.774723,22.835313,22.894716,22.957575,23.017434,23.080055,23.141954,23.200828,23.263695,23.327979,23.390933,23.455821,23.517015,23.577733,23.644639,23.705577,23.773254,23.840678,23.907121,23.974278,24.044465,24.110308,24.18062,24.250802,24.320484,24.394608,24.469284,24.543049,24.619262,24.698226,24.777116,24.853307,24.934141,25.013799,25.094917,25.178177,25.261806,25.353009,25.440931,25.526688,25.618876,25.712658,25.809557,25.907704,26.007991,26.110629,26.213444,26.315841,26.422461,26.539188,26.657939,26.782602,26.904234,27.029675,27.160932,27.29358,27.437005,27.580801,27.721204,27.874704,28.029362,28.184844,28.344156,28.527547,28.707467,28.890574,29.087013,29.28942,29.494023,29.73602,29.962782,30.213038,30.488638,30.777638,31.092333,31.409877,31.797894,32.205333,32.667793,33.18184,33.730521,34.388274,35.119538,36.00061,37.067633,38.520252,40.844203,59.322602];
  Object.freeze(TABLE);


  // Indices 0–27 form a hue circle; 28–31 are neutrals.
  // Smooth affinity peaks for adjacent and opposite hues, with no hard thresholds.
  const HUE_AFFINITY = Array.from({ length: 15 }, (_, d) =>
    d === 7 ? 0 : Math.cos(Math.PI * d / 14) ** 2);

  function harmonyBits(distinct) {
    const k = distinct.length;
    if (k < 2) return 0; // Exact matches are already scored by color count.

    let affinity = 0;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      const a = distinct[i], b = distinct[j];
      if (a >= 28 && b >= 28) affinity += 0.7 + 0.1 * Math.abs(a - b);
      else if (a >= 28 || b >= 28) affinity += 0.4;
      else {
        const gap = Math.abs(a - b);
        affinity += HUE_AFFINITY[Math.min(gap, 28 - gap)];
      }
    }

    // A bounded aesthetic refinement, not an independent probability.
    // Fewer distinct colors get a smaller extra bonus to avoid double-counting.
    const mean = affinity / (k * (k - 1) / 2);
    return 3 * (k - 1) / 4 * mean * mean;
  }

  // Material desirability varies by role; underlying 1/1024 odds do not.
  const MATERIAL_PREFERENCE = { background: 3, eyes: 2.25, mouth: 1.5, irises: 0.75, pupils: 0 };
  // CIELAB L* of the fixed palette in ubu.js.
  const PALETTE_LIGHTNESS = [67.237363,51.166448,58.851028,72.682379,59.321958,81.764616,81.576377,54.943346,71.288069,89.258374,80.608683,48.984148,54.115251,74.775752,72.747768,47.908774,38.786654,52.980324,43.860233,67.900489,73.078965,51.370274,32.699905,55.633768,42.693184,32.109538,65.985145,55.038603,96.934153,46.596918,18.846899,5.461632];
  const EYE_TRAVEL = 66.05 - 30.7126;
  const TAIL_SURPRISE_04 = Float64Array.from({ length: 1024 }, (_, v) => 0.4 * surprise(tailProbability(v)));
  const STANDARD_MOUTH_RATIO = 151.915 / 53.0061;
  const MAX_MOUTH_CHANGE = Math.max(
    Math.abs(Math.log((61.4252 / 79.50915) / STANDARD_MOUTH_RATIO)),
    Math.abs(Math.log((250.99 / 26.50305) / STANDARD_MOUTH_RATIO))
  );

  function percentile(bits) {
    if (!Number.isFinite(bits)) throw new RangeError('Rarity bits must be finite.');
    if (bits < TABLE[0]) return 0;
    const steps = TABLE.length - 1;
    if (bits >= TABLE[steps]) return 100;
    let low = 0, high = steps;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (TABLE[mid] <= bits) low = mid;
      else high = mid - 1;
    }
    if (low === steps) return 100;
    const curr = TABLE[low], next = TABLE[low + 1];
    const frac = next > curr ? (bits - curr) / (next - curr) : 0;
    return (low + frac) / steps * 100;
  }

  function scoreRarity(model) {
    return appearanceRarity(model.originalModel || model);
  }
  function appearanceRarity(model) {
    const a = Object.values(model.attributes);
    const breakdown = {};

    // Rare finishes and default matte outcomes.
    breakdown.finishes = a.reduce(
      (sum, part) => sum + surprise(part.texture ? 1 / 1024 : 31 / 32),
      0
    );
    breakdown.materialPreference = Object.entries(model.attributes).reduce(
      (sum, [role, part]) => sum + (part.texture ? (MATERIAL_PREFERENCE[role] || 0) : 0), 0
    );

    // Number of distinct colors across five slots.
    let colorMask = 0;
    for (let i = 0; i < a.length; i++) colorMask |= 1 << a[i].color;
    const distinctColors = [];
    while (colorMask) {
      const lsb = colorMask & -colorMask;
      distinctColors.push(31 - Math.clz32(lsb));
      colorMask ^= lsb;
    }
    const k = distinctColors.length;
    let colorP = STIRLING[k] / 32 ** 5;
    for (let i = 0; i < k; i++) colorP *= 32 - i;
    breakdown.colors = surprise(colorP);
    breakdown.harmony = harmonyBits(distinctColors);

    // Perceptual contrast between adjacent rendered layers.
    breakdown.contrast = 0;
    const attrs = model.attributes;
    if (attrs.background && attrs.eyes && attrs.irises && attrs.pupils && attrs.mouth) {
      const l = role => PALETTE_LIGHTNESS[attrs[role].color];
      const gap = (a, b) => ((l(a) - l(b)) / 100) ** 2;
      breakdown.contrast = 0.8 * gap('background', 'eyes') +
        0.6 * gap('eyes', 'irises') +
        0.5 * gap('irises', 'pupils') +
        0.6 * gap('background', 'mouth');
    }

    // Visible mouth-corner pattern.
    const corners = model.mouth.corners;
    const count = corners.filter(Boolean).length;
    const mask = corners.reduce((n, cut) => (n << 1) | Number(cut), 0);
    let cornerP = (15 / 16) ** (6 - count) * (1 / 16) ** count;
    if (mask === 12 || mask === 3) cornerP += 15 / 256;
    if (mask === 15) cornerP += 1 / 256;
    breakdown.corners = surprise(cornerP);

    // Curvature is expressed only on active corners; central cuts are independent.
    for (let i = 0; i < 4; i++) if (corners[i]) breakdown.corners += surprise(model.mouth.curved?.[i] ? 1 / 4 : 3 / 4);
    breakdown.mouthCuts = 0;
    for (const active of [model.mouth.lipNotch, model.mouth.horizontalCut]) breakdown.mouthCuts += surprise(active ? 1 / 64 : 63 / 64);
    if (model.mouth.lipNotch) breakdown.mouthCuts += surprise(model.mouth.notchCurved ? 1 / 4 : 3 / 4);
    breakdown.eyelids = 0;
    if (model.eyelids) {
      const active = model.eyelids.active, count = active.filter(Boolean).length;
      const mask = active.reduce((n, v) => (n << 1) | Number(v), 0);
      let p = (15 / 16) ** (6 - count) * (1 / 16) ** count;
      if (mask === 12 || mask === 3) p += 15 / 256;
      if (mask === 15) p += 1 / 256;
      breakdown.eyelids = surprise(p);
      if ((active[0] && model.eyelids.raw[0] !== 511) || (active[2] && model.eyelids.raw[2] !== 511))
        breakdown.eyelids += surprise(model.eyelids.angleFlip ? 1 / 1024 : 1023 / 1024);
      if ((active[0] || active[2]) && model.eyelids.raw[1] !== model.eyelids.raw[3])
        breakdown.eyelids += surprise(model.eyelids.depthFlip ? 1 / 1024 : 1023 / 1024);
    }

    // Left-eye flips. Neutral offsets make flips invisible.
    breakdown.eyeFlips = 0;
    for (let i = 0; i < 2; i++) {
      if (model.eyes.raw[i] === 511) continue;
      const flipped = i === 0 ? model.eyes.flipX : model.eyes.flipY;
      breakdown.eyeFlips += surprise(flipped ? 1 / 1024 : 1023 / 1024);
    }

    // Continuous two-sided tail rarity, accounting for capped eye travel.
    breakdown.geometry = 0;
    const rawGeometry = [...model.mouth.raw, ...model.eyes.raw];
    for (let i = 0; i < rawGeometry.length; i++) {
      const v = rawGeometry[i];
      let visible = 1;
      const eye = model.eyes;
      if (i >= 4 && Number.isFinite(eye.dx) && Number.isFinite(eye.dy) &&
          Number.isFinite(eye.leftX) && Number.isFinite(eye.leftY)) {
        const t = (v - 511) / (v <= 511 ? 511 : 512);
        const expected = Math.abs(t * t * t) * EYE_TRAVEL;
        if (expected > 0) {
          const observed = i === 4
            ? (Math.abs(eye.dx) + Math.abs(eye.leftX)) / 2
            : (Math.abs(eye.dy) + Math.abs(eye.leftY)) / 2;
          visible = Math.min(1, observed / expected);
        }
      }
      breakdown.geometry += TAIL_SURPRISE_04[v] * visible;
    }

    // Only geometry expressed on the rendered face.
    breakdown.featureGeometry = 0;
    const mouth = model.mouth;
    if (Number.isFinite(mouth.width) && Number.isFinite(mouth.height)) {
      const standard = STANDARD_MOUTH_RATIO;
      const maxChange = MAX_MOUTH_CHANGE;
      const change = Math.abs(Math.log((mouth.width / mouth.height) / standard)) / maxChange;
      breakdown.featureGeometry += 0.65 * Math.min(1, change) ** 2;
    }
    if (mouth.horizontalCut && Number.isFinite(mouth.openingRatio))
      breakdown.featureGeometry += 0.65 * Math.min(1, mouth.openingRatio) ** 2;
    if (model.eyes.left?.lids && model.eyes.right?.lids) {
      for (const eye of [model.eyes.left, model.eyes.right]) {
        for (const lid of eye.lids) {
          if (!lid.active) continue;
          breakdown.featureGeometry += 0.25 * ((lid.angle / 30) ** 2 +
            (lid.depth / EYE_TRAVEL) ** 2);
        }
      }
    }

    // Joint word-count/length categories; only three-word placement affects rarity.
    const { praenomen, cognomen, cognomenBeforeNomen } = model.parts;
    const surroundingLength = praenomen.length + cognomen.length;
    const nameProbability = praenomen && cognomen ? (cognomenBeforeNomen ? 3 / 128 : 21 / 128) :
      surroundingLength === 0 ? 5 / 16 : surroundingLength === 6 ? 1 / 8 : 3 / 8;
    breakdown.name = surprise(nameProbability);

    const bits = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
    return { bits, percentile: percentile(bits), breakdown };
  }

  // A starter pack, guest team or CPU team: one ubu from each of the three rarest deciles,
  // commonest first. Each draw is ordinary random DNA, kept only if it lands in its decile
  // and, when given, `keep(model)` accepts it (a CPU team's Brawn band).
  function starterTeam(ubu, keep = null) {
    return [70, 80, 90].map(decile => {
      for (;;) {
        const dna = ubu.randomDNA(), model = ubu.decode(dna);
        if (Math.min(90, Math.floor(scoreRarity(model).percentile / 10) * 10) === decile && (!keep || keep(model))) return ubu.toCode(dna);
      }
    });
  }

  const api = Object.freeze({ scoreRarity, appearanceRarity, tailProbability, percentile, starterTeam, TABLE });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.rarity = api;
})(globalThis);
