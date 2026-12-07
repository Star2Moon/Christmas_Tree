import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';

const BURST_SLOTS = 8;
const RAYS_PER_BURST = 280;
const PLUME_SAMPLES = 10; // Sample 0 = burning star pellet head, Samples 1..9 = tapered glowing charcoal/jewel plume
const LINE_SEGMENTS = 6;
const ROCKET_SPARKS_PER_SLOT = 32;

// Timeline split within uAges[slot] (0..1):
// 0.001 .. LAUNCH_SPLIT = Ascending mortar rocket climbing from behind the distant horizon
// LAUNCH_SPLIT .. 1.000 = Detonation flash + volumetric 3D spherical bloom + weeping ember rain
const LAUNCH_SPLIT = 0.18;

const TOTAL_PLUME_POINTS = BURST_SLOTS * RAYS_PER_BURST * PLUME_SAMPLES;
const TOTAL_LINE_VERTS = BURST_SLOTS * RAYS_PER_BURST * LINE_SEGMENTS * 2;
const TOTAL_ROCKET_POINTS = BURST_SLOTS * ROCKET_SPARKS_PER_SLOT;

// Authentic 3D Pyrotechnic Shell Morphologies:
// 0 = Imperial Brocade Golden Willow (锦冠金柳 — dense 3D weeping liquid-gold canopy)
// 1 = Dual-Pistil Aurora Chrysanthemum (双芯流光牡丹菊 — contrasting inner jewel pistil + long outer streamers)
// 2 = Color-Changing Diamond Strobe Peony (变色银闪牡丹 — vivid jewel burst erupting into crisp strobe glitter)
// 3 = Golden Palm & Tilted Saturn Ring (金椰星环礼花 — thick overarching golden palm fronds + 3D jewel ring)
// 4 = Crackle Crown Dahlia (锦菊碎星礼花 — high-velocity radial dahlia spokes + delayed crackling gold dust)
const SLOT_STYLES = [0, 1, 2, 3, 1, 0, 2, 4] as const;

// Drag coefficients tailored to each pyrotechnic shell's aerodynamic profile
const STYLE_DRAG_K: Record<number, number> = {
  0: 4.15, // Brocade Willow: sweeping expansive arc before heavy weeping droop
  1: 5.35, // Dual-Pistil Chrysanthemum: crisp spherical expansion holding a full crown
  2: 6.1,  // Strobe Peony: rapid high-impulse snap into a round glittering sphere
  3: 4.55, // Golden Palm & Ring: lush arching palm fronds
  4: 5.1,  // Crackle Dahlia: punchy straight radial spokes
};

// Frequency-band slot pools for 3-band music onset choreography:
// Low (Bass/Drums) -> Imperial Brocade Willow (0, 5) & Dual-Pistil Chrysanthemum (1)
// Mid (Vocals/Chords) -> Dual-Pistil Chrysanthemum (4), Golden Palm & Saturn Ring (3), Strobe Peony (2)
// High (Melody/Chimes) -> Diamond Strobe Peony (6) & Crackle Crown Dahlia (7)
const BASS_SLOT_POOL = [0, 5, 1] as const;
const MID_SLOT_POOL = [4, 3, 2] as const;
const HIGH_SLOT_POOL = [6, 7] as const;

type FireworkBand = 'bass' | 'mid' | 'high' | 'ambient';

interface LaunchOptions {
  sideBias?: number;
  preferredSlot?: number;
  band?: FireworkBand;
  strength?: number;
  fastLaunch?: boolean;
}

const SHARED_PYRO_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uOrigins[${BURST_SLOTS}];
  uniform vec3 uLaunchStarts[${BURST_SLOTS}];
  uniform float uAges[${BURST_SLOTS}];
  uniform vec3 uColorsA[${BURST_SLOTS}];
  uniform vec3 uColorsB[${BURST_SLOTS}];
  uniform float uScales[${BURST_SLOTS}];
  uniform float uSpins[${BURST_SLOTS}];
  uniform float uDragK[${BURST_SLOTS}];

  void fetchPyroSlot(
    int slot,
    out vec3 origin,
    out vec3 launchStart,
    out float age,
    out vec3 colA,
    out vec3 colB,
    out float bScale,
    out float spin,
    out float kDrag
  ) {
    origin = uOrigins[0];
    launchStart = uLaunchStarts[0];
    age = uAges[0];
    colA = uColorsA[0];
    colB = uColorsB[0];
    bScale = uScales[0];
    spin = uSpins[0];
    kDrag = uDragK[0];

    for (int i = 1; i < ${BURST_SLOTS}; i++) {
      if (i == slot) {
        origin = uOrigins[i];
        launchStart = uLaunchStarts[i];
        age = uAges[i];
        colA = uColorsA[i];
        colB = uColorsB[i];
        bScale = uScales[i];
        spin = uSpins[i];
        kDrag = uDragK[i];
      }
    }
  }

  vec3 rotateY3D(vec3 v, float ang) {
    float c = cos(ang);
    float s = sin(ang);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
  }

  // Rising mortar trajectory from behind distant mountains up to detonation apex
  vec3 evalMortarPos(vec3 launchStart, vec3 origin, float spin, float u) {
    float uc = clamp(u, 0.0, 1.0);
    // Decelerates smoothly under gravity as mortar approaches apogee
    float easeY = 1.0 - pow(1.0 - uc, 2.15);
    vec3 pos = mix(launchStart, origin, uc);
    pos.y = mix(launchStart.y, origin.y, easeY);
    // Subtle aerodynamic corkscrew wobble while climbing
    float wobbleAmp = (1.0 - uc) * sin(uc * 3.14159265) * 0.24;
    pos.x += sin(uc * 20.0 + spin * 3.0) * wobbleAmp;
    pos.z += cos(uc * 20.0 + spin * 3.0) * wobbleAmp;
    return pos;
  }

  // Realistic aerial shell star ballistics:
  // Explosive high-Mach radial impulse + exponential aerodynamic drag + terminal-velocity gravity weeping + night-breeze curl
  vec3 evalStarBallisticPos(
    vec3 origin,
    vec3 localDir,
    vec3 turbVec,
    float spin,
    float speed,
    float bScale,
    float gravMul,
    float kDrag,
    float t
  ) {
    vec3 worldDir = rotateY3D(localDir, spin);
    vec3 worldTurb = rotateY3D(turbVec, spin);

    float normDrag = (1.0 - exp(-t * kDrag)) / max(0.25, 1.0 - exp(-kDrag));
    vec3 pos = origin + worldDir * (normDrag * speed * bScale);

    // Drag-damped terminal gravity droop (creates signature weeping willow & chrysanthemum rain)
    float gravDrop = gravMul * (2.35 * pow(max(0.0, t), 1.68));
    pos.y -= gravDrop;

    // Gentle high-altitude breeze + thermal ember micro-turbulence in late cascade
    float lateDrift = pow(max(0.0, t), 1.55);
    pos += worldTurb * (lateDrift * 0.42 * bScale * 0.2);
    pos.x += lateDrift * 0.28;
    return pos;
  }
`;

// ============================================================================
// Pass 0: Ascending Mortar Rocket & Golden Charcoal Climb Trail
// ============================================================================
const rocketVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  ${SHARED_PYRO_GLSL}

  attribute float aSlot;
  attribute float aTrailIdx; // 0.0 = rocket head, 0..1 = trailing sparks
  attribute vec3 aJitter;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vIsHead;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, launchStart, colA, colB;
    float age, bScale, spin, kDrag;
    fetchPyroSlot(slot, origin, launchStart, age, colA, colB, bScale, spin, kDrag);

    // Active during climb (0 .. LAUNCH_SPLIT) plus brief 0.05s smoke-spark tail lingering right after detonation
    float maxRocketAge = ${LAUNCH_SPLIT.toFixed(2)} + 0.055;
    if (age <= 0.001 || age >= maxRocketAge) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vIsHead = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float rawU = age / ${LAUNCH_SPLIT.toFixed(2)};
    float trailLag = aTrailIdx * 0.34;
    float sampleU = rawU - trailLag;

    // Hide head once shell detonates (rawU > 1.0), let trailing sparks finish dissipating
    if (sampleU <= 0.0 || sampleU > 1.015) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vIsHead = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    vec3 pos = evalMortarPos(launchStart, origin, spin, sampleU);
    // Trailing charcoal sparks spread & drop slightly behind the ascending shell
    float wakeAge = aTrailIdx;
    pos += aJitter * (wakeAge * 0.36);
    pos.y -= wakeAge * wakeAge * 0.55;

    float isHead = step(aTrailIdx, 0.005);
    vIsHead = isHead;

    float postBurstFade = 1.0 - smoothstep(0.98, 1.30, rawU);
    float flicker = 0.72 + 0.28 * sin(uTime * 38.0 + aJitter.x * 41.0 + aTrailIdx * 25.0);

    vec3 headCol = vec3(1.0, 0.95, 0.84) * 1.55;
    vec3 sparkCol = mix(vec3(1.0, 0.84, 0.52), vec3(0.85, 0.42, 0.14), pow(wakeAge, 0.8)) * 1.15;
    vColor = mix(sparkCol, headCol, isHead);

    float trailFade = pow(max(0.0, 1.0 - wakeAge), 1.65);
    vAlpha = mix(trailFade * flicker * 0.78, 0.98, isHead) * postBurstFade * smoothstep(0.0, 0.06, sampleU);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float ptSize = mix(mix(4.6, 1.6, wakeAge), 8.2, isHead);
    gl_PointSize = clamp(ptSize * uPixelRatio * (26.0 / max(10.0, -mvPos.z)), 1.4, 12.0);
  }
`;

const rocketFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vIsHead;

  void main() {
    if (vAlpha < 0.012) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = exp(-d * mix(9.5, 14.0, vIsHead));
    float halo = smoothstep(0.5, 0.05, d) * 0.35;
    float alpha = clamp((core + halo) * vAlpha, 0.0, 1.0);
    if (alpha < 0.015) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

// ============================================================================
// Pass 1: Detonation Ignition Flash & Warm Illuminated Core Smoke Halo
// ============================================================================
const flashVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  ${SHARED_PYRO_GLSL}

  attribute float aSlot;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vFlashPhase;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, launchStart, colA, colB;
    float age, bScale, spin, kDrag;
    fetchPyroSlot(slot, origin, launchStart, age, colA, colB, bScale, spin, kDrag);

    if (age < ${LAUNCH_SPLIT.toFixed(2)} || age >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vFlashPhase = 1.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float bAge = (age - ${LAUNCH_SPLIT.toFixed(2)}) / ${(1.0 - LAUNCH_SPLIT).toFixed(2)};
    if (bAge > 0.52) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vFlashPhase = 1.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    vFlashPhase = bAge;
    // Brief bright white-gold detonation flash (bAge < 0.07) transitioning into soft warm illuminated shell smoke
    float ignition = exp(-bAge * 26.0);
    float smokeGlow = exp(-bAge * 6.2) * smoothstep(0.0, 0.05, bAge);

    vec3 shellHue = mix(colA, colB, 0.42);
    vColor = mix(shellHue * 1.05, vec3(1.0, 0.96, 0.88) * 1.75, ignition);
    vAlpha = clamp(ignition * 0.72 + smokeGlow * 0.22, 0.0, 0.9);

    vec4 mvPos = modelViewMatrix * vec4(origin, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float worldRadius = bScale * mix(22.0, 56.0, smoothstep(0.0, 0.36, bAge));
    gl_PointSize = clamp(worldRadius * uPixelRatio * (24.0 / max(12.0, -mvPos.z)), 12.0, 135.0);
  }
`;

const flashFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vFlashPhase;

  void main() {
    if (vAlpha < 0.006) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float hotCenter = exp(-d * 11.5) * exp(-vFlashPhase * 18.0);
    float softCloud = pow(max(0.0, 1.0 - d * 2.0), 2.35) * 0.65;
    float alpha = clamp((hotCenter + softCloud) * vAlpha, 0.0, 1.0);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

// ============================================================================
// Pass 2: Ultra-Fine Filament Streamer Backbone (LineSegments)
// ============================================================================
const filamentVertexShader = /* glsl */ `
  ${SHARED_PYRO_GLSL}

  attribute float aSlot;
  attribute vec3 aLocalDir;
  attribute vec3 aTurbVec;
  attribute float aSpeed;
  attribute float aColorMix;
  attribute float aGravMul;
  attribute float aTrailLen;
  attribute float aBurnLife;
  attribute float aTrailFrac;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, launchStart, colA, colB;
    float age, bScale, spin, kDrag;
    fetchPyroSlot(slot, origin, launchStart, age, colA, colB, bScale, spin, kDrag);

    if (age < ${LAUNCH_SPLIT.toFixed(2)} || age >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float bAge = (age - ${LAUNCH_SPLIT.toFixed(2)}) / ${(1.0 - LAUNCH_SPLIT).toFixed(2)};
    float lifeP = bAge / max(0.35, aBurnLife);
    if (lifeP >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Dynamic trail length grows swiftly after burst and stretches during gravity weeping
    float dynTrail = aTrailLen * smoothstep(0.0, 0.16, bAge) * (0.88 + 0.28 * lifeP);
    float tailT = max(0.0, bAge - dynTrail);
    float sampleT = mix(bAge, tailT, aTrailFrac);

    vec3 pos = evalStarBallisticPos(
      origin,
      aLocalDir,
      aTurbVec,
      spin,
      aSpeed,
      bScale,
      aGravMul,
      kDrag,
      sampleT
    );

    vec3 chemCol = mix(colA, colB, aColorMix);
    vec3 charcoalGold = vec3(0.92, 0.55, 0.20);
    vec3 deepEmber = vec3(0.65, 0.28, 0.08);

    // Thermal cooling along the streamer wake & across lifetime
    vec3 wakeCol = mix(chemCol, charcoalGold, smoothstep(0.12, 0.72, aTrailFrac));
    wakeCol = mix(wakeCol, deepEmber, smoothstep(0.65, 1.0, aTrailFrac));
    wakeCol = mix(wakeCol, charcoalGold, smoothstep(0.62, 0.95, lifeP) * 0.55);

    float tipHot = pow(max(0.0, 1.0 - aTrailFrac), 2.6);
    float initFlash = exp(-bAge * 14.0);
    vColor = mix(wakeCol, vec3(1.0, 0.97, 0.90), tipHot * 0.34 + initFlash * 0.35);

    float fadeIn = smoothstep(0.0, 0.035, bAge);
    float fadeOut = 1.0 - smoothstep(0.68, 1.0, lifeP);
    float taper = pow(max(0.0, 1.0 - aTrailFrac), 1.75);
    vAlpha = fadeIn * fadeOut * taper * 0.42;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const filamentFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.01) discard;
    gl_FragColor = vec4(vColor, clamp(vAlpha, 0.0, 1.0));
  }
`;

// ============================================================================
// Pass 3: Volumetric Tapered Pyrotechnic Plumes + Strobe Star Pellets (Points)
// Bypasses WebGL 1px line cap for lush, glowing, multi-layered firework crowns
// ============================================================================
const plumeVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  ${SHARED_PYRO_GLSL}

  attribute float aSlot;
  attribute vec3 aLocalDir;
  attribute vec3 aTurbVec;
  attribute float aSpeed;
  attribute float aColorMix;
  attribute float aGravMul;
  attribute float aTrailLen;
  attribute float aSparkPhase;
  attribute float aBurnLife;
  attribute float aStrobeAmt;
  attribute float aTrailFrac; // 0.0 = burning chemical star head, 0.07..1.0 = tapered ember plume

  varying vec3 vColor;
  varying float vAlpha;
  varying float vIsHead;
  varying float vStrobe;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, launchStart, colA, colB;
    float age, bScale, spin, kDrag;
    fetchPyroSlot(slot, origin, launchStart, age, colA, colB, bScale, spin, kDrag);

    if (age < ${LAUNCH_SPLIT.toFixed(2)} || age >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vIsHead = 0.0;
      vStrobe = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float bAge = (age - ${LAUNCH_SPLIT.toFixed(2)}) / ${(1.0 - LAUNCH_SPLIT).toFixed(2)};
    float lifeP = bAge / max(0.35, aBurnLife);
    if (lifeP >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vIsHead = 0.0;
      vStrobe = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float isHead = step(aTrailFrac, 0.005);
    vIsHead = isHead;

    float dynTrail = aTrailLen * smoothstep(0.0, 0.16, bAge) * (0.9 + 0.32 * lifeP);
    float tailT = max(0.0, bAge - dynTrail);
    float sampleT = mix(bAge, tailT, aTrailFrac);

    vec3 pos = evalStarBallisticPos(
      origin,
      aLocalDir,
      aTurbVec,
      spin,
      aSpeed,
      bScale,
      aGravMul,
      kDrag,
      sampleT
    );

    // Subtle charcoal spark scatter along the trailing plume wake
    pos += aTurbVec * (aTrailFrac * aTrailFrac * 0.18);

    // Thermal Blackbody + Pyrotechnic Salt Color Evolution:
    // Ignition white-gold -> saturated jewel/brocade color -> cooling golden-copper charcoal dust
    vec3 chemCol = mix(colA, colB, aColorMix);
    vec3 warmGold = vec3(0.98, 0.72, 0.34);
    vec3 copperEmber = vec3(0.76, 0.36, 0.12);

    // Late-stage chemical coat transition toward warm weeping brocade gold
    vec3 headBaseCol = mix(chemCol, warmGold, smoothstep(0.62, 0.94, lifeP) * 0.58);

    vec3 plumeCol = mix(headBaseCol, warmGold, smoothstep(0.08, 0.58, aTrailFrac));
    plumeCol = mix(plumeCol, copperEmber, smoothstep(0.52, 1.0, aTrailFrac));

    // Delayed Pyrotechnic Strobe / Crackling Glitter (银闪 / 金闪雷) in final 58% of star burn
    float strobeWindow = smoothstep(0.34, 0.52, lifeP) * (1.0 - smoothstep(0.92, 1.0, lifeP));
    float strobeOsc = 0.5 + 0.5 * sin(uTime * (27.0 + fract(aSparkPhase) * 9.0) + aSparkPhase * 37.0);
    float strobePop = pow(strobeOsc, 9.0) * strobeWindow * aStrobeAmt;
    vStrobe = strobePop * isHead;

    float initFlash = exp(-bAge * 13.5);
    float headHotness = pow(max(0.0, 1.0 - aTrailFrac), 3.2);

    vec3 finalCol = mix(
      plumeCol,
      vec3(1.0, 0.98, 0.92),
      headHotness * (0.34 + initFlash * 0.48) + vStrobe * 0.65
    );

    // HDR luminance: star tips & strobe pops kiss Bloom (> 1.02) while smoky ember wakes stay rich & non-bloated
    float hdrGain = mix(0.92 + headHotness * 0.25, 1.36 + initFlash * 0.52 + vStrobe * 1.15, isHead);
    vColor = finalCol * hdrGain;

    float fadeIn = smoothstep(0.0, 0.03, bAge);
    float fadeOut = 1.0 - smoothstep(0.66, 1.0, lifeP);
    float wakeShimmer = 0.78 + 0.22 * sin(uTime * 24.0 + aSparkPhase * 19.0 + aTrailFrac * 14.0);

    float plumeAlpha = pow(max(0.0, 1.0 - aTrailFrac), 1.48) * 0.44 * wakeShimmer;
    // Subtle baseline dim during strobe valleys so strobe flashes pop like real magnesium glitters
    float headTwinkle = mix(1.0, 0.52 + 0.48 * strobeOsc, strobeWindow * aStrobeAmt * 0.65);
    float headAlpha = clamp(0.94 * headTwinkle + vStrobe * 0.5, 0.0, 1.0);

    vAlpha = fadeIn * fadeOut * mix(plumeAlpha, headAlpha, isHead);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float headSize = mix(6.8, 3.2, lifeP) * (0.88 + 0.24 * aSpeed) + vStrobe * 2.6;
    float wakeSize = mix(4.9, 1.55, aTrailFrac) * mix(1.0, 0.68, lifeP);
    float rawSize = mix(wakeSize, headSize, isHead);

    gl_PointSize = clamp(rawSize * uPixelRatio * (24.0 / max(10.0, -mvPos.z)), 1.25, 11.5);
  }
`;

const plumeFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vIsHead;
  varying float vStrobe;

  void main() {
    if (vAlpha < 0.01) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Silky radial glow for plume wake; crisp incandescent diamond pellet + micro cross-glint for star head
    float wakeGlow = exp(-d * 7.8) * smoothstep(0.5, 0.06, d);
    float headCore = exp(-d * 14.5) + exp(-d * 5.6) * 0.30;
    float crossSpikes = (exp(-abs(uv.x) * 32.0) * exp(-abs(uv.y) * 6.8)
                       + exp(-abs(uv.y) * 32.0) * exp(-abs(uv.x) * 6.8)) * (0.38 + vStrobe * 0.55);

    float shape = mix(wakeGlow, headCore + crossSpikes, vIsHead);
    float finalAlpha = clamp(shape * vAlpha, 0.0, 1.0);
    if (finalAlpha < 0.012) discard;

    gl_FragColor = vec4(vColor, finalAlpha);
  }
`;

// ============================================================================
// Pass 4: Crisp Needle-Fine Night-Sky Shooting Stars
// ============================================================================
const meteorVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const meteorFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    float head = smoothstep(0.84, 1.0, vUv.x);
    float tail = pow(clamp(vUv.x, 0.0, 1.0), 3.4);
    float across = 1.0 - abs(vUv.y - 0.5) * 2.0;
    float profile = smoothstep(0.18, 0.92, across);

    vec3 col = mix(uColor, vec3(1.0, 0.99, 1.0), head * 0.85) * (1.12 + head * 0.55);
    float alpha = tail * profile * uOpacity;
    if (alpha < 0.015) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface MeteorState {
  mesh: THREE.Mesh | null;
  mat: THREE.ShaderMaterial | null;
  active: boolean;
  age: number;
  duration: number;
  start: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  cooldown: number;
}

interface EncoreFireworksProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

/**
 * Authentic pyrotechnic chemical color pairs [Outer Canopy / Primary, Inner Pistil / Accent]
 * calibrated to match real night-sky aerial shells against the obsidian-gold & aurora cosmos.
 */
const getThemeFireworkPairs = (theme: TreeThemeConfig): Array<[string, string]> => {
  if (theme.id === 'volt') {
    return [
      ['#FFD27D', '#FFF5DC'], // Imperial Brocade Champagne Gold
      ['#F59E0B', '#FEF08A'], // Rich Amber-Gold & Lemon Spark
      ['#FDA4AF', '#FDE68A'], // Rose-Gold & Champagne Pistil
      ['#6EE7B7', '#FDE68A'], // Aurora Mint-Emerald & Gold Core
      ['#FCD34D', '#FFFFFF'], // Pure Crown Gold & Silver Strobe
    ];
  }
  if (theme.id === 'frozen') {
    return [
      ['#7DD3FC', '#FFF8EB'], // Arctic Sapphire-Cyan & Warm Silver
      ['#5EEAD4', '#FDE68A'], // Aurora Teal & Champagne Pistil
      ['#C4B5FD', '#E0F2FE'], // Amethyst Frost & Ice Diamond
      ['#FFD485', '#E0F2FE'], // Champagne Gold & Glacier Pistil
      ['#93C5FD', '#FDE047'], // Celestial Blue & Golden Core
    ];
  }
  // Obsidian Black-Gold & Aurora Default (directly referencing the realistic video fireworks):
  return [
    ['#FFD27D', '#FFF3D1'], // 0: Pure Imperial Brocade Gold & Warm White-Gold
    ['#5EEAD4', '#FDE68A'], // 1: Aurora Emerald-Cyan Outer + Champagne-Gold Pistil
    ['#FDA4AF', '#FCD34D'], // 2: Coral-Rose Peony + Warm Amber-Gold Core
    ['#7DD3FC', '#FEF3C7'], // 3: Icy Diamond-Cyan + Pale Champagne Strobe
    ['#FBBF24', '#FFE4E6'], // 4: Rich Golden-Amber Willow + Blush Pearl Tips
    ['#A7F3D0', '#FDBA74'], // 5: Mint-Aurora Green + Warm Copper-Gold Pistil
  ];
};

interface RaySpec {
  lx: number;
  ly: number;
  lz: number;
  tx: number;
  ty: number;
  tz: number;
  speed: number;
  colorMix: number;
  gravMul: number;
  trailLen: number;
  phase: number;
  burnLife: number;
  strobeAmt: number;
}

const randomUnitVec3 = (): [number, number, number] => {
  const u = Math.random();
  const v = Math.random();
  const theta = 2 * Math.PI * u;
  const phi = Math.acos(2 * v - 1);
  return [
    Math.sin(phi) * Math.cos(theta),
    Math.cos(phi),
    Math.sin(phi) * Math.sin(theta),
  ];
};

/**
 * Generates authentic 3D volumetric pyrotechnic shell distributions with inner pistils,
 * outer canopies, natural pellet mass variance, and delayed crackling strobe glitters.
 */
const buildBurstRays = (style: number, count: number): RaySpec[] => {
  const rays: RaySpec[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  if (style === 0) {
    // 0: IMPERIAL BROCADE GOLDEN WILLOW (锦冠金柳)
    // Dense 3D spherical burst with long weeping liquid-gold trails and shimmering gold dust tips
    const canopyCount = Math.floor(count * 0.78);
    const coreCount = count - canopyCount;

    for (let i = 0; i < canopyCount; i++) {
      const u = (i + 0.5) / canopyCount;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.08;
      const theta = goldenAngle * i + (Math.random() - 0.5) * 0.14;
      const lx = Math.sin(phi) * Math.cos(theta);
      const ly = Math.cos(phi);
      const lz = Math.sin(phi) * Math.sin(theta);
      const [tx, ty, tz] = randomUnitVec3();

      rays.push({
        lx,
        ly,
        lz,
        tx,
        ty,
        tz,
        speed: 0.84 + Math.random() * 0.30,
        colorMix: Math.random() * 0.35,
        gravMul: 1.52 + Math.random() * 0.32, // Heavy weeping cascade
        trailLen: 0.38 + Math.random() * 0.12,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.78 + Math.random() * 0.22,
        strobeAmt: 0.48 + Math.random() * 0.35,
      });
    }

    for (let i = 0; i < coreCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      const [tx, ty, tz] = randomUnitVec3();
      rays.push({
        lx,
        ly,
        lz,
        tx,
        ty,
        tz,
        speed: 0.36 + Math.random() * 0.32,
        colorMix: 0.72 + Math.random() * 0.28,
        gravMul: 1.28 + Math.random() * 0.25,
        trailLen: 0.28 + Math.random() * 0.08,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.68 + Math.random() * 0.24,
        strobeAmt: 0.65 + Math.random() * 0.35,
      });
    }
    return rays;
  }

  if (style === 1) {
    // 1: DUAL-PISTIL AURORA CHRYSANTHEMUM (双芯流光牡丹菊)
    // Expansive outer spherical petal streamers + contrasting inner spherical pistil + bright heart sparks
    const outerCount = Math.floor(count * 0.62);
    const pistilCount = Math.floor(count * 0.28);
    const sparkCount = count - outerCount - pistilCount;

    for (let i = 0; i < outerCount; i++) {
      const u = (i + 0.5) / outerCount;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.06;
      const theta = goldenAngle * i + (Math.random() - 0.5) * 0.1;
      const [tx, ty, tz] = randomUnitVec3();

      rays.push({
        lx: Math.sin(phi) * Math.cos(theta),
        ly: Math.cos(phi),
        lz: Math.sin(phi) * Math.sin(theta),
        tx,
        ty,
        tz,
        speed: 0.94 + (Math.random() - 0.5) * 0.14,
        colorMix: 0.04 + Math.random() * 0.18, // Pure outer petal hue
        gravMul: 0.88 + Math.random() * 0.18,
        trailLen: 0.30 + Math.random() * 0.08,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.76 + Math.random() * 0.24,
        strobeAmt: 0.42 + Math.random() * 0.35,
      });
    }

    for (let i = 0; i < pistilCount; i++) {
      const u = (i + 0.5) / pistilCount;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.08;
      const theta = goldenAngle * i + 1.1;
      const [tx, ty, tz] = randomUnitVec3();

      rays.push({
        lx: Math.sin(phi) * Math.cos(theta),
        ly: Math.cos(phi),
        lz: Math.sin(phi) * Math.sin(theta),
        tx,
        ty,
        tz,
        speed: 0.54 + (Math.random() - 0.5) * 0.1,
        colorMix: 0.82 + Math.random() * 0.18, // Contrasting inner pistil hue
        gravMul: 0.76 + Math.random() * 0.16,
        trailLen: 0.24 + Math.random() * 0.06,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.70 + Math.random() * 0.22,
        strobeAmt: 0.55 + Math.random() * 0.35,
      });
    }

    for (let i = 0; i < sparkCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      const [tx, ty, tz] = randomUnitVec3();
      rays.push({
        lx,
        ly,
        lz,
        tx,
        ty,
        tz,
        speed: 0.22 + Math.random() * 0.24,
        colorMix: 0.9,
        gravMul: 0.65,
        trailLen: 0.16,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.55 + Math.random() * 0.28,
        strobeAmt: 0.85,
      });
    }
    return rays;
  }

  if (style === 2) {
    // 2: COLOR-CHANGING DIAMOND STROBE PEONY (变色银闪牡丹)
    // High-impulse spherical shell whose stars erupt into intense diamond-silver twinkling glitters
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.07;
      const theta = goldenAngle * i + (Math.random() - 0.5) * 0.12;
      const [tx, ty, tz] = randomUnitVec3();
      const isInner = i % 4 === 0;

      rays.push({
        lx: Math.sin(phi) * Math.cos(theta),
        ly: Math.cos(phi),
        lz: Math.sin(phi) * Math.sin(theta),
        tx,
        ty,
        tz,
        speed: isInner ? 0.60 + Math.random() * 0.16 : 0.96 + (Math.random() - 0.5) * 0.14,
        colorMix: isInner ? 0.78 + Math.random() * 0.22 : Math.random() * 0.28,
        gravMul: 0.74 + Math.random() * 0.18,
        trailLen: isInner ? 0.20 : 0.24 + Math.random() * 0.06,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.74 + Math.random() * 0.26,
        strobeAmt: 0.88 + Math.random() * 0.12, // High-intensity silver/gold strobe glitter
      });
    }
    return rays;
  }

  if (style === 3) {
    // 3: GOLDEN PALM & TILTED SATURN PISTIL RING (金椰星环礼花)
    // 24 thick overarching multi-strand golden palm fronds + crisp 3D tilted jewel ring
    const frondBranches = 24;
    const palmCount = Math.floor(count * 0.58);
    const ringCount = Math.floor(count * 0.30);
    const coreCount = count - palmCount - ringCount;

    const branchDirs: Array<[number, number, number]> = [];
    for (let b = 0; b < frondBranches; b++) {
      const u = (b + 0.5) / frondBranches;
      // Slightly favor upper & mid hemisphere so palm fronds arch overhead majestically
      const cosPhi = 1 - 1.72 * u;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const theta = goldenAngle * b;
      branchDirs.push([sinPhi * Math.cos(theta), cosPhi, sinPhi * Math.sin(theta)]);
    }

    for (let i = 0; i < palmCount; i++) {
      const bDir = branchDirs[i % frondBranches];
      const [jx, jy, jz] = randomUnitVec3();
      const spread = 0.075;
      const rx = bDir[0] + jx * spread;
      const ry = bDir[1] + jy * spread;
      const rz = bDir[2] + jz * spread;
      const len = Math.hypot(rx, ry, rz) || 1;
      const [tx, ty, tz] = randomUnitVec3();
      // Stagger speeds slightly along each frond so it forms a thick, lush palm leaf plume
      const rankFrac = Math.floor(i / frondBranches) / Math.ceil(palmCount / frondBranches);

      rays.push({
        lx: rx / len,
        ly: ry / len,
        lz: rz / len,
        tx,
        ty,
        tz,
        speed: 0.72 + rankFrac * 0.38 + (Math.random() - 0.5) * 0.05,
        colorMix: 0.75 + Math.random() * 0.25, // Warm champagne-gold palm fronds
        gravMul: 1.25 + Math.random() * 0.22,
        trailLen: 0.36 + Math.random() * 0.08,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.76 + Math.random() * 0.24,
        strobeAmt: 0.45 + Math.random() * 0.3,
      });
    }

    // Crisp 3D tilted Saturn jewel ring encircling the golden palm
    const tilt = 0.44;
    for (let i = 0; i < ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.04;
      const lx = Math.cos(a);
      const ly = Math.sin(a) * Math.sin(tilt) + (Math.random() - 0.5) * 0.03;
      const lz = Math.sin(a) * Math.cos(tilt);
      const len = Math.hypot(lx, ly, lz) || 1;
      const [tx, ty, tz] = randomUnitVec3();

      rays.push({
        lx: lx / len,
        ly: ly / len,
        lz: lz / len,
        tx,
        ty,
        tz,
        speed: 1.04 + (Math.random() - 0.5) * 0.05,
        colorMix: Math.random() * 0.18, // Contrasting jewel ring hue
        gravMul: 0.64,
        trailLen: 0.24,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.78 + Math.random() * 0.2,
        strobeAmt: 0.75,
      });
    }

    for (let i = 0; i < coreCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      const [tx, ty, tz] = randomUnitVec3();
      rays.push({
        lx,
        ly,
        lz,
        tx,
        ty,
        tz,
        speed: 0.28 + Math.random() * 0.26,
        colorMix: 0.5,
        gravMul: 0.72,
        trailLen: 0.18,
        phase: Math.random() * Math.PI * 2,
        burnLife: 0.62 + Math.random() * 0.25,
        strobeAmt: 0.85,
      });
    }
    return rays;
  }

  // 4: CRACKLE CROWN DAHLIA (锦菊碎星礼花)
  // High-velocity bold Dahlia spokes with trailing crackling ember clusters
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.09;
    const theta = goldenAngle * i + (Math.random() - 0.5) * 0.15;
    const [tx, ty, tz] = randomUnitVec3();
    const isCrackleCluster = i % 3 === 0;

    rays.push({
      lx: Math.sin(phi) * Math.cos(theta),
      ly: Math.cos(phi),
      lz: Math.sin(phi) * Math.sin(theta),
      tx,
      ty,
      tz,
      speed: isCrackleCluster ? 0.68 + Math.random() * 0.34 : 1.02 + (Math.random() - 0.5) * 0.12,
      colorMix: isCrackleCluster ? 0.76 + Math.random() * 0.24 : Math.random() * 0.3,
      gravMul: isCrackleCluster ? 1.15 : 0.92,
      trailLen: isCrackleCluster ? 0.26 : 0.33,
      phase: Math.random() * Math.PI * 2,
      burnLife: 0.72 + Math.random() * 0.28,
      strobeAmt: isCrackleCluster ? 0.96 : 0.52,
    });
  }
  return rays;
};

const _originTmp = new THREE.Vector3();
const _launchStartTmp = new THREE.Vector3();

export const EncoreFireworks: React.FC<EncoreFireworksProps> = ({ busRef, theme }) => {
  const slotAgesRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS));
  const slotLaunchDursRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS).fill(0.52));
  const slotBloomDursRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS).fill(2.75));

  const nextSlotRef = useRef(0);
  const bandCursorsRef = useRef({ bass: 0, mid: 0, high: 0 });
  const flankSignRef = useRef(1);
  const autoTimerRef = useRef(1.2);
  const musicIdleTimerRef = useRef(2.6);
  const bassCooldownRef = useRef(0);
  const midCooldownRef = useRef(0);
  const highCooldownRef = useRef(0);
  const globalCooldownRef = useRef(0);
  const climaxCooldownRef = useRef(0);
  const meteorHighCooldownRef = useRef(0);
  const lastManualNonceRef = useRef(0);
  const openingSaluteFiredRef = useRef(false);
  const lastReplayNonceRef = useRef(0);
  const queuedVolleyRef = useRef<Array<{ delay: number; options: LaunchOptions }>>([]);

  // 6 Reusable needle-fine diagonal night-sky meteors
  const meteorsRef = useRef<MeteorState[]>([]);
  if (meteorsRef.current.length === 0) {
    meteorsRef.current = Array.from({ length: 6 }, (_, i) => ({
      mesh: null,
      mat: null,
      active: false,
      age: 0,
      duration: 1.25,
      start: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      speed: 28,
      cooldown: 2.2 + i * 2.8,
    }));
  }

  // Static GPU BufferGeometries for all 4 coordinated pyrotechnic passes (zero CPU buffer updates per frame)
  const { rocketGeo, flashGeo, filamentGeo, plumeGeo } = useMemo(() => {
    // 0. Ascending Rocket Mortar Geometry
    const rPos = new Float32Array(TOTAL_ROCKET_POINTS * 3);
    const rSlots = new Float32Array(TOTAL_ROCKET_POINTS);
    const rTrailIdx = new Float32Array(TOTAL_ROCKET_POINTS);
    const rJitters = new Float32Array(TOTAL_ROCKET_POINTS * 3);

    let rPtr = 0;
    for (let s = 0; s < BURST_SLOTS; s++) {
      for (let k = 0; k < ROCKET_SPARKS_PER_SLOT; k++) {
        rSlots[rPtr] = s;
        rTrailIdx[rPtr] = k === 0 ? 0.0 : Math.pow(k / (ROCKET_SPARKS_PER_SLOT - 1), 1.12);
        const [jx, jy, jz] = randomUnitVec3();
        rJitters[rPtr * 3] = jx;
        rJitters[rPtr * 3 + 1] = jy;
        rJitters[rPtr * 3 + 2] = jz;
        rPtr++;
      }
    }

    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
    rGeo.setAttribute('aSlot', new THREE.BufferAttribute(rSlots, 1));
    rGeo.setAttribute('aTrailIdx', new THREE.BufferAttribute(rTrailIdx, 1));
    rGeo.setAttribute('aJitter', new THREE.BufferAttribute(rJitters, 3));

    // 1. Detonation Core Flash Geometry (1 point per slot)
    const flPos = new Float32Array(BURST_SLOTS * 3);
    const flSlots = new Float32Array(BURST_SLOTS);
    for (let s = 0; s < BURST_SLOTS; s++) {
      flSlots[s] = s;
    }
    const flGeo = new THREE.BufferGeometry();
    flGeo.setAttribute('position', new THREE.BufferAttribute(flPos, 3));
    flGeo.setAttribute('aSlot', new THREE.BufferAttribute(flSlots, 1));

    // 2. Filament Backbone & 3. Volumetric Tapered Plume + Star Heads
    const linePos = new Float32Array(TOTAL_LINE_VERTS * 3);
    const lineSlots = new Float32Array(TOTAL_LINE_VERTS);
    const lineDirs = new Float32Array(TOTAL_LINE_VERTS * 3);
    const lineTurbs = new Float32Array(TOTAL_LINE_VERTS * 3);
    const lineSpeeds = new Float32Array(TOTAL_LINE_VERTS);
    const lineColorMixes = new Float32Array(TOTAL_LINE_VERTS);
    const lineGravMuls = new Float32Array(TOTAL_LINE_VERTS);
    const lineTrailLens = new Float32Array(TOTAL_LINE_VERTS);
    const lineBurnLives = new Float32Array(TOTAL_LINE_VERTS);
    const lineTrailFracs = new Float32Array(TOTAL_LINE_VERTS);

    const pPos = new Float32Array(TOTAL_PLUME_POINTS * 3);
    const pSlots = new Float32Array(TOTAL_PLUME_POINTS);
    const pDirs = new Float32Array(TOTAL_PLUME_POINTS * 3);
    const pTurbs = new Float32Array(TOTAL_PLUME_POINTS * 3);
    const pSpeeds = new Float32Array(TOTAL_PLUME_POINTS);
    const pColorMixes = new Float32Array(TOTAL_PLUME_POINTS);
    const pGravMuls = new Float32Array(TOTAL_PLUME_POINTS);
    const pTrailLens = new Float32Array(TOTAL_PLUME_POINTS);
    const pPhases = new Float32Array(TOTAL_PLUME_POINTS);
    const pBurnLives = new Float32Array(TOTAL_PLUME_POINTS);
    const pStrobeAmts = new Float32Array(TOTAL_PLUME_POINTS);
    const pTrailFracs = new Float32Array(TOTAL_PLUME_POINTS);

    let lIdx = 0;
    let pIdx = 0;

    for (let s = 0; s < BURST_SLOTS; s++) {
      const rays = buildBurstRays(SLOT_STYLES[s], RAYS_PER_BURST);
      for (let r = 0; r < rays.length; r++) {
        const ray = rays[r];

        // Volumetric Plume Points: Sample 0 = star head, Samples 1..9 = tapered ember plume
        for (let smp = 0; smp < PLUME_SAMPLES; smp++) {
          const frac = smp === 0 ? 0.0 : Math.pow(smp / (PLUME_SAMPLES - 1), 1.18);
          pSlots[pIdx] = s;
          pDirs[pIdx * 3] = ray.lx;
          pDirs[pIdx * 3 + 1] = ray.ly;
          pDirs[pIdx * 3 + 2] = ray.lz;
          pTurbs[pIdx * 3] = ray.tx;
          pTurbs[pIdx * 3 + 1] = ray.ty;
          pTurbs[pIdx * 3 + 2] = ray.tz;
          pSpeeds[pIdx] = ray.speed;
          pColorMixes[pIdx] = ray.colorMix;
          pGravMuls[pIdx] = ray.gravMul;
          pTrailLens[pIdx] = ray.trailLen;
          pPhases[pIdx] = ray.phase;
          pBurnLives[pIdx] = ray.burnLife;
          pStrobeAmts[pIdx] = ray.strobeAmt;
          pTrailFracs[pIdx] = frac;
          pIdx++;
        }

        // Connected 6-segment fine streamer filament
        for (let seg = 0; seg < LINE_SEGMENTS; seg++) {
          const f0 = seg / LINE_SEGMENTS;
          const f1 = (seg + 1) / LINE_SEGMENTS;
          for (let end = 0; end < 2; end++) {
            lineSlots[lIdx] = s;
            lineDirs[lIdx * 3] = ray.lx;
            lineDirs[lIdx * 3 + 1] = ray.ly;
            lineDirs[lIdx * 3 + 2] = ray.lz;
            lineTurbs[lIdx * 3] = ray.tx;
            lineTurbs[lIdx * 3 + 1] = ray.ty;
            lineTurbs[lIdx * 3 + 2] = ray.tz;
            lineSpeeds[lIdx] = ray.speed;
            lineColorMixes[lIdx] = ray.colorMix;
            lineGravMuls[lIdx] = ray.gravMul;
            lineTrailLens[lIdx] = ray.trailLen;
            lineBurnLives[lIdx] = ray.burnLife;
            lineTrailFracs[lIdx] = end === 0 ? f0 : f1;
            lIdx++;
          }
        }
      }
    }

    const fGeo = new THREE.BufferGeometry();
    fGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    fGeo.setAttribute('aSlot', new THREE.BufferAttribute(lineSlots, 1));
    fGeo.setAttribute('aLocalDir', new THREE.BufferAttribute(lineDirs, 3));
    fGeo.setAttribute('aTurbVec', new THREE.BufferAttribute(lineTurbs, 3));
    fGeo.setAttribute('aSpeed', new THREE.BufferAttribute(lineSpeeds, 1));
    fGeo.setAttribute('aColorMix', new THREE.BufferAttribute(lineColorMixes, 1));
    fGeo.setAttribute('aGravMul', new THREE.BufferAttribute(lineGravMuls, 1));
    fGeo.setAttribute('aTrailLen', new THREE.BufferAttribute(lineTrailLens, 1));
    fGeo.setAttribute('aBurnLife', new THREE.BufferAttribute(lineBurnLives, 1));
    fGeo.setAttribute('aTrailFrac', new THREE.BufferAttribute(lineTrailFracs, 1));

    const plGeo = new THREE.BufferGeometry();
    plGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    plGeo.setAttribute('aSlot', new THREE.BufferAttribute(pSlots, 1));
    plGeo.setAttribute('aLocalDir', new THREE.BufferAttribute(pDirs, 3));
    plGeo.setAttribute('aTurbVec', new THREE.BufferAttribute(pTurbs, 3));
    plGeo.setAttribute('aSpeed', new THREE.BufferAttribute(pSpeeds, 1));
    plGeo.setAttribute('aColorMix', new THREE.BufferAttribute(pColorMixes, 1));
    plGeo.setAttribute('aGravMul', new THREE.BufferAttribute(pGravMuls, 1));
    plGeo.setAttribute('aTrailLen', new THREE.BufferAttribute(pTrailLens, 1));
    plGeo.setAttribute('aSparkPhase', new THREE.BufferAttribute(pPhases, 1));
    plGeo.setAttribute('aBurnLife', new THREE.BufferAttribute(pBurnLives, 1));
    plGeo.setAttribute('aStrobeAmt', new THREE.BufferAttribute(pStrobeAmts, 1));
    plGeo.setAttribute('aTrailFrac', new THREE.BufferAttribute(pTrailFracs, 1));

    return { rocketGeo: rGeo, flashGeo: flGeo, filamentGeo: fGeo, plumeGeo: plGeo };
  }, []);

  // Shared array objects referenced identically across all 4 pyrotechnic passes
  const sharedUniforms = useMemo(() => {
    const origins = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, 8, -18));
    const launchStarts = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, -4.5, -18));
    const ages = Array.from({ length: BURST_SLOTS }, () => 0);
    const colorsA = Array.from({ length: BURST_SLOTS }, () => new THREE.Color('#FFD27D'));
    const colorsB = Array.from({ length: BURST_SLOTS }, () => new THREE.Color('#FFF3D1'));
    const scales = Array.from({ length: BURST_SLOTS }, () => 4.8);
    const spins = Array.from({ length: BURST_SLOTS }, () => 0);
    const dragK = Array.from({ length: BURST_SLOTS }, (_, i) => STYLE_DRAG_K[SLOT_STYLES[i]] ?? 5.0);

    const initPR = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1;
    const base = {
      uTime: { value: 0 },
      uOrigins: { value: origins },
      uLaunchStarts: { value: launchStarts },
      uAges: { value: ages },
      uColorsA: { value: colorsA },
      uColorsB: { value: colorsB },
      uScales: { value: scales },
      uSpins: { value: spins },
      uDragK: { value: dragK },
    };

    return {
      rocketUniforms: { ...base, uPixelRatio: { value: initPR } },
      flashUniforms: { ...base, uPixelRatio: { value: initPR } },
      filamentUniforms: { ...base },
      plumeUniforms: { ...base, uPixelRatio: { value: initPR } },
      origins,
      launchStarts,
      ages,
      colorsA,
      colorsB,
      scales,
      spins,
      dragK,
    };
  }, []);

  const meteorGeo = useMemo(() => new THREE.PlaneGeometry(4.8, 0.075), []);
  const meteorUniformList = useMemo(
    () =>
      Array.from({ length: 6 }, () => ({
        uColor: { value: new THREE.Color('#FDE68A') },
        uOpacity: { value: 0 },
      })),
    []
  );

  useEffect(() => {
    return () => {
      rocketGeo.dispose();
      flashGeo.dispose();
      filamentGeo.dispose();
      plumeGeo.dispose();
      meteorGeo.dispose();
    };
  }, [rocketGeo, flashGeo, filamentGeo, plumeGeo, meteorGeo]);

  const pickSlotFromPool = (pool: readonly number[], bandKey: 'bass' | 'mid' | 'high'): number | null => {
    const startCursor = bandCursorsRef.current[bandKey] % pool.length;
    for (let offset = 0; offset < pool.length; offset++) {
      const idx = (startCursor + offset) % pool.length;
      const candidate = pool[idx];
      if (slotAgesRef.current[candidate] <= 0.001) {
        bandCursorsRef.current[bandKey] = (idx + 1) % pool.length;
        return candidate;
      }
    }
    // Recycle oldest slot only once its weeping embers have mostly faded (> 72%)
    let oldestSlot = -1;
    let oldestAge = 0.72;
    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i];
      if (slotAgesRef.current[candidate] > oldestAge) {
        oldestAge = slotAgesRef.current[candidate];
        oldestSlot = candidate;
      }
    }
    return oldestSlot >= 0 ? oldestSlot : null;
  };

  const triggerShootingStar = () => {
    const meteors = meteorsRef.current;
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      if (!m.active && m.mesh && m.mat) {
        m.active = true;
        m.age = 0;
        m.duration = 0.85 + Math.random() * 0.4;
        const az = -Math.PI / 2 + (Math.random() - 0.5) * 1.85;
        const dist = 40 + Math.random() * 14;
        const startY = 17.5 + Math.random() * 8.5;
        m.start.set(Math.cos(az) * dist, startY, Math.sin(az) * dist);

        const dirSign = Math.random() < 0.5 ? 1 : -1;
        const tangX = -Math.sin(az) * dirSign;
        const tangZ = Math.cos(az) * dirSign;
        m.dir.set(tangX * 0.86, -0.44, tangZ * 0.86).normalize();
        m.speed = 28 + Math.random() * 11;
        m.mat.uniforms.uColor.value.set(
          i % 2 === 0 ? theme.concert.beamPrimary : theme.concert.beamSecondary
        );
        return true;
      }
    }
    return false;
  };

  const launchBurst = (opts: LaunchOptions = {}): boolean => {
    const band: FireworkBand = opts.band ?? 'ambient';
    const strength = THREE.MathUtils.clamp(opts.strength ?? 0.55, 0, 1);

    let slot: number | null = null;
    if (opts.preferredSlot !== undefined) {
      slot = opts.preferredSlot % BURST_SLOTS;
    } else if (band === 'bass') {
      slot = pickSlotFromPool(BASS_SLOT_POOL, 'bass');
    } else if (band === 'mid') {
      slot = pickSlotFromPool(MID_SLOT_POOL, 'mid');
    } else if (band === 'high') {
      slot = pickSlotFromPool(HIGH_SLOT_POOL, 'high');
    } else {
      for (let offset = 0; offset < BURST_SLOTS; offset++) {
        const cand = (nextSlotRef.current + offset) % BURST_SLOTS;
        if (slotAgesRef.current[cand] <= 0.001 || slotAgesRef.current[cand] > 0.74) {
          slot = cand;
          nextSlotRef.current = (cand + 1) % BURST_SLOTS;
          break;
        }
      }
    }

    if (slot === null) return false;

    const shellStyle = SLOT_STYLES[slot];
    const isWillow = shellStyle === 0;

    // Camera-calibrated sky flank framing ([0, 3.6, 23.2], fov=45):
    // Places bursts cleanly in the upper-left and upper-right night sky above the snow-capped mountains,
    // framing the Christmas tree without clipping off the top edge or overlapping the tree's core cone.
    let sideBias = opts.sideBias;
    if (sideBias === undefined) {
      flankSignRef.current *= -1;
      if (band === 'bass') {
        sideBias = flankSignRef.current * (0.68 + Math.random() * 0.36);
      } else if (band === 'mid') {
        sideBias = flankSignRef.current * (0.52 + Math.random() * 0.48);
      } else if (band === 'high') {
        sideBias = flankSignRef.current * (0.45 + Math.random() * 0.58);
      } else {
        sideBias = flankSignRef.current * (0.58 + Math.random() * 0.42);
      }
    }

    const depthZ = -(15.5 + Math.random() * 6.5); // -15.5 .. -22.0
    const lateralX = sideBias * (12.8 + Math.random() * 3.4) + (Math.random() - 0.5) * 1.4;

    let apexY = 5.4 + Math.random() * 3.8; // Prime upper-third sky window (never clipped!)
    let scale = 4.4 + strength * 1.15 + Math.random() * 0.45;
    let launchDur = opts.fastLaunch ? 0.36 + Math.random() * 0.08 : 0.50 + Math.random() * 0.14;
    let bloomDur = isWillow ? 2.95 + Math.random() * 0.4 : 2.35 + Math.random() * 0.35;

    if (band === 'bass') {
      apexY = 5.2 + Math.random() * 2.9;
      scale = 4.85 + strength * 1.25 + Math.random() * 0.35;
      bloomDur = isWillow ? 3.1 + Math.random() * 0.35 : 2.55 + Math.random() * 0.3;
    } else if (band === 'mid') {
      apexY = 5.8 + Math.random() * 3.1;
      scale = 4.45 + strength * 1.05 + Math.random() * 0.35;
    } else if (band === 'high') {
      apexY = 6.6 + Math.random() * 3.0;
      scale = 4.05 + strength * 0.95 + Math.random() * 0.3;
      bloomDur = 2.2 + Math.random() * 0.3;
    }

    _originTmp.set(lateralX, apexY, depthZ);
    sharedUniforms.origins[slot].copy(_originTmp);

    // Mortar launchpad behind the distant mountain horizon ridge
    _launchStartTmp.set(
      lateralX * (0.86 + (Math.random() - 0.5) * 0.08),
      -4.6 - Math.random() * 1.1,
      depthZ - 1.2
    );
    sharedUniforms.launchStarts[slot].copy(_launchStartTmp);

    // Select authentic pyrotechnic chemical color pair
    const pairs = getThemeFireworkPairs(theme);
    let pairIdx = Math.floor(Math.random() * pairs.length);
    if (isWillow) {
      // Brocade Golden Willows favor rich champagne-gold & amber-gold liquid rain
      const willowPool = [0, 4, 2];
      pairIdx = willowPool[Math.floor(Math.random() * willowPool.length)] % pairs.length;
    } else if (band === 'bass') {
      const bassPairs = [0, 2, 4];
      pairIdx = bassPairs[Math.floor(Math.random() * bassPairs.length)] % pairs.length;
    } else if (band === 'mid') {
      const midPairs = [1, 2, 5];
      pairIdx = midPairs[Math.floor(Math.random() * midPairs.length)] % pairs.length;
    } else if (band === 'high') {
      const highPairs = [1, 3, 5];
      pairIdx = highPairs[Math.floor(Math.random() * highPairs.length)] % pairs.length;
    }

    const pair = pairs[pairIdx];
    sharedUniforms.colorsA[slot].set(pair[0]);
    sharedUniforms.colorsB[slot].set(pair[1]);

    sharedUniforms.scales[slot] = scale;
    sharedUniforms.spins[slot] = Math.random() * Math.PI * 2;
    slotLaunchDursRef.current[slot] = launchDur;
    slotBloomDursRef.current[slot] = bloomDur;
    slotAgesRef.current[slot] = 0.002;
    return true;
  };

  useFrame(({ clock, gl }, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = clock.getElapsedTime();
    const {
      growthProgress,
      introReplayNonce,
      audioPlaying,
      audioEnergy,
      audioBassOnset,
      audioMidOnset,
      audioHighOnset,
      audioChorus,
      fireworkBurstNonce,
    } = busRef.current;

    // Reset opening salute flag if user replays the opening spiral tree growth ritual ('R' / 重播)
    if (introReplayNonce !== lastReplayNonceRef.current) {
      lastReplayNonceRef.current = introReplayNonce;
      openingSaluteFiredRef.current = false;
    }

    // Celebratory Twin Opening Salute right as the spiral comet crowns the Christmas tree star topper
    if (!openingSaluteFiredRef.current && growthProgress >= 0.93) {
      openingSaluteFiredRef.current = true;
      queuedVolleyRef.current.push(
        {
          delay: 0.02,
          options: { sideBias: -0.78, preferredSlot: 0, band: 'bass', strength: 0.78 },
        },
        {
          delay: 0.36,
          options: { sideBias: 0.82, preferredSlot: 1, band: 'mid', strength: 0.76 },
        }
      );
      autoTimerRef.current = 2.6;
      musicIdleTimerRef.current = 3.2;
    }

    // 1. Manual / Encore 3-Shell Grand Pyrotechnic Volley ('F' / 烟花 button)
    if (fireworkBurstNonce !== lastManualNonceRef.current) {
      lastManualNonceRef.current = fireworkBurstNonce;
      queuedVolleyRef.current.push(
        {
          delay: 0.0,
          options: { sideBias: -0.88, preferredSlot: 0, band: 'bass', strength: 0.88, fastLaunch: true },
        },
        {
          delay: 0.22,
          options: { sideBias: 0.88, preferredSlot: 1, band: 'mid', strength: 0.86, fastLaunch: true },
        },
        {
          delay: 0.46,
          options: { sideBias: -0.45, preferredSlot: 3, band: 'high', strength: 0.85, fastLaunch: true },
        }
      );
    }

    for (let i = queuedVolleyRef.current.length - 1; i >= 0; i--) {
      queuedVolleyRef.current[i].delay -= dt;
      if (queuedVolleyRef.current[i].delay <= 0) {
        const item = queuedVolleyRef.current[i];
        launchBurst(item.options);
        queuedVolleyRef.current.splice(i, 1);
      }
    }

    // 2. Dual-Mode Choreography (holds passive sky calm during the 3.8s opening spiral growth ritual)
    if (growthProgress >= 0.90) {
      if (audioPlaying) {
        bassCooldownRef.current = Math.max(0, bassCooldownRef.current - dt);
        midCooldownRef.current = Math.max(0, midCooldownRef.current - dt);
        highCooldownRef.current = Math.max(0, highCooldownRef.current - dt);
        globalCooldownRef.current = Math.max(0, globalCooldownRef.current - dt);
        climaxCooldownRef.current = Math.max(0, climaxCooldownRef.current - dt);
        meteorHighCooldownRef.current = Math.max(0, meteorHighCooldownRef.current - dt);
        musicIdleTimerRef.current -= dt;

        const chorus = THREE.MathUtils.clamp(audioChorus, 0, 1);
        const minGlobalGap = THREE.MathUtils.lerp(0.30, 0.16, chorus);
        const bassGap = THREE.MathUtils.lerp(1.18, 0.60, chorus);
        const midGap = THREE.MathUtils.lerp(1.26, 0.66, chorus);
        const highGap = THREE.MathUtils.lerp(1.08, 0.54, chorus);

        // Chorus Climax Twin-Bloom: synchronized strong bass + mid swell launches balanced L+R pair
        if (
          chorus > 0.58 &&
          audioBassOnset > 0.54 &&
          audioMidOnset > 0.36 &&
          climaxCooldownRef.current <= 0 &&
          globalCooldownRef.current <= 0
        ) {
          const launched = launchBurst({
            band: 'bass',
            sideBias: -0.84,
            strength: audioBassOnset,
            fastLaunch: true,
          });
          if (launched) {
            queuedVolleyRef.current.push({
              delay: 0.16,
              options: {
                band: 'mid',
                sideBias: 0.84,
                strength: audioMidOnset,
                fastLaunch: true,
              },
            });
            bassCooldownRef.current = bassGap * 1.15;
            midCooldownRef.current = midGap * 1.15;
            globalCooldownRef.current = minGlobalGap * 1.4;
            climaxCooldownRef.current = 3.2;
            musicIdleTimerRef.current = 3.6;
          }
        } else if (globalCooldownRef.current <= 0) {
          let fired = false;

          if (audioBassOnset > 0.22 && bassCooldownRef.current <= 0) {
            if (launchBurst({ band: 'bass', strength: audioBassOnset, fastLaunch: true })) {
              bassCooldownRef.current = bassGap;
              globalCooldownRef.current = minGlobalGap;
              musicIdleTimerRef.current = 3.6;
              fired = true;
            }
          }

          if (!fired && audioMidOnset > 0.22 && midCooldownRef.current <= 0) {
            if (launchBurst({ band: 'mid', strength: audioMidOnset, fastLaunch: true })) {
              midCooldownRef.current = midGap;
              globalCooldownRef.current = minGlobalGap;
              musicIdleTimerRef.current = 3.6;
              fired = true;
            }
          }

          if (!fired && audioHighOnset > 0.22 && highCooldownRef.current <= 0) {
            if (launchBurst({ band: 'high', strength: audioHighOnset, fastLaunch: true })) {
              highCooldownRef.current = highGap;
              globalCooldownRef.current = minGlobalGap;
              musicIdleTimerRef.current = 3.6;
              fired = true;
            }
          }
        }

        if (audioHighOnset > 0.34 && meteorHighCooldownRef.current <= 0) {
          if (triggerShootingStar()) {
            meteorHighCooldownRef.current = THREE.MathUtils.lerp(1.65, 0.75, chorus);
          }
        }

        if (musicIdleTimerRef.current <= 0) {
          launchBurst({ band: 'mid', strength: 0.42 });
          musicIdleTimerRef.current = 3.2 + Math.random() * 1.1;
        }
      } else {
        // Serene ambient pyrotechnic cadence when music is paused
        autoTimerRef.current -= dt;
        if (autoTimerRef.current <= 0) {
          launchBurst({ band: 'ambient', strength: 0.58 });
          autoTimerRef.current = 2.1 + Math.random() * 1.3;
        }
      }
    }

    // 3. Advance Two-Phase Shell Timelines & Sync Shared GPU Uniforms
    const pr = gl.getPixelRatio();
    sharedUniforms.rocketUniforms.uTime.value = t;
    sharedUniforms.flashUniforms.uTime.value = t;
    sharedUniforms.filamentUniforms.uTime.value = t;
    sharedUniforms.plumeUniforms.uTime.value = t;

    sharedUniforms.rocketUniforms.uPixelRatio.value = pr;
    sharedUniforms.flashUniforms.uPixelRatio.value = pr;
    sharedUniforms.plumeUniforms.uPixelRatio.value = pr;

    for (let i = 0; i < BURST_SLOTS; i++) {
      const curAge = slotAgesRef.current[i];
      if (curAge > 0) {
        if (curAge < LAUNCH_SPLIT) {
          // Phase A: Ascending mortar climb
          const launchRate = LAUNCH_SPLIT / Math.max(0.22, slotLaunchDursRef.current[i]);
          slotAgesRef.current[i] = curAge + dt * launchRate;
        } else {
          // Phase B: Spherical detonation, aerodynamic deceleration & weeping ember rain
          const bloomRate = (1.0 - LAUNCH_SPLIT) / Math.max(1.4, slotBloomDursRef.current[i]);
          slotAgesRef.current[i] = curAge + dt * bloomRate;
          if (slotAgesRef.current[i] >= 1.0) {
            slotAgesRef.current[i] = 0;
          }
        }
      }
      sharedUniforms.ages[i] = slotAgesRef.current[i];
    }

    // 4. Update Needle-Fine Diagonal Night-Sky Shooting Stars
    const meteors = meteorsRef.current;
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      if (!m.mesh || !m.mat) continue;

      if (!m.active) {
        const passiveRate = growthProgress < 0.85 ? 0.25 : audioPlaying ? 0.38 + audioEnergy * 0.25 : 0.85;
        m.cooldown -= dt * passiveRate;
        m.mesh.visible = false;
        if (m.cooldown <= 0) {
          m.active = true;
          m.age = 0;
          m.duration = 0.95 + Math.random() * 0.45;
          const az = -Math.PI / 2 + (Math.random() - 0.5) * 2.1;
          const dist = 42 + Math.random() * 14;
          const startY = 17 + Math.random() * 9;
          m.start.set(Math.cos(az) * dist, startY, Math.sin(az) * dist);

          const dirSign = Math.random() < 0.5 ? 1 : -1;
          const tangX = -Math.sin(az) * dirSign;
          const tangZ = Math.cos(az) * dirSign;
          m.dir.set(tangX * 0.86, -0.44, tangZ * 0.86).normalize();
          m.speed = 26 + Math.random() * 12;
          m.mat.uniforms.uColor.value.set(
            i % 2 === 0 ? theme.concert.beamPrimary : theme.concert.beamSecondary
          );
        }
        continue;
      }

      m.age += dt / m.duration;
      if (m.age >= 1) {
        m.active = false;
        m.cooldown = 3.4 + Math.random() * 4.8;
        m.mesh.visible = false;
        continue;
      }

      m.mesh.visible = true;
      const distTraveled = m.age * m.speed * m.duration;
      m.mesh.position.set(
        m.start.x + m.dir.x * distTraveled,
        m.start.y + m.dir.y * distTraveled,
        m.start.z + m.dir.z * distTraveled
      );

      const yaw = Math.atan2(m.dir.x, m.dir.z);
      m.mesh.rotation.set(0, yaw - Math.PI / 2, Math.asin(m.dir.y));

      const opacity = Math.sin(m.age * Math.PI) * 0.85;
      m.mat.uniforms.uOpacity.value = opacity;
    }
  });

  return (
    <group>
      {/* Pass 0: Ascending Mortar Rockets climbing from behind the mountain horizon */}
      <points geometry={rocketGeo} frustumCulled={false} renderOrder={3}>
        <shaderMaterial
          vertexShader={rocketVertexShader}
          fragmentShader={rocketFragmentShader}
          uniforms={sharedUniforms.rocketUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* Pass 1: Detonation Core Flash & Warm Illuminated Shell Smoke Halo */}
      <points geometry={flashGeo} frustumCulled={false} renderOrder={3}>
        <shaderMaterial
          vertexShader={flashVertexShader}
          fragmentShader={flashFragmentShader}
          uniforms={sharedUniforms.flashUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* Pass 2: Fine Continuous Streamer Filaments */}
      <lineSegments geometry={filamentGeo} frustumCulled={false} renderOrder={4}>
        <shaderMaterial
          vertexShader={filamentVertexShader}
          fragmentShader={filamentFragmentShader}
          uniforms={sharedUniforms.filamentUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </lineSegments>

      {/* Pass 3: Volumetric Tapered Pyrotechnic Plumes & Strobe Star Pellets */}
      <points geometry={plumeGeo} frustumCulled={false} renderOrder={5}>
        <shaderMaterial
          vertexShader={plumeVertexShader}
          fragmentShader={plumeFragmentShader}
          uniforms={sharedUniforms.plumeUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* Pass 4: Needle-Fine Night-Sky Shooting Stars */}
      {meteorUniformList.map((u, idx) => (
        <mesh
          key={`meteor-${idx}`}
          geometry={meteorGeo}
          visible={false}
          frustumCulled={false}
          renderOrder={2}
          ref={(el) => {
            if (meteorsRef.current[idx]) {
              meteorsRef.current[idx].mesh = el;
            }
          }}
        >
          <shaderMaterial
            ref={(el) => {
              if (meteorsRef.current[idx]) {
                meteorsRef.current[idx].mat = el;
              }
            }}
            vertexShader={meteorVertexShader}
            fragmentShader={meteorFragmentShader}
            uniforms={u}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
};
