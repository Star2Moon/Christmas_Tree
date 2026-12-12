import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';

const BURST_SLOTS = 10;
const RAYS_PER_BURST = 300;
const PLUME_SAMPLES = 9; // Sample 0 = burning chemical pellet head, Samples 1..8 = tapered ember plume
const LINE_SEGMENTS = 5;
const ROCKET_SPARKS_PER_SLOT = 30;

// Timeline split within uAges[slot] (0..1):
// 0.001 .. LAUNCH_SPLIT = Ascending mortar rocket climbing from distant horizon
// LAUNCH_SPLIT .. 1.000 = Primary detonation + curated 3D/multi-break/2027 pyrotechnic blooms
const LAUNCH_SPLIT = 0.17;

const TOTAL_PLUME_POINTS = BURST_SLOTS * RAYS_PER_BURST * PLUME_SAMPLES;
const TOTAL_LINE_VERTS = BURST_SLOTS * RAYS_PER_BURST * LINE_SEGMENTS * 2;
const TOTAL_ROCKET_POINTS = BURST_SLOTS * ROCKET_SPARKS_PER_SLOT;

// Curated High-Realism Pyrotechnic Morphologies (5-point star, 6-point snowflake & butterfly removed):
const STYLE_BROCADE_WILLOW = 0;      // 锦冠金柳
const STYLE_DUAL_CHRYSANTHEMUM = 1;  // 双芯流光牡丹菊
const STYLE_STROBE_PEONY = 2;        // 变色银闪牡丹
const STYLE_HORSETAIL = 3;           // 高空金瀑马尾礼花
const STYLE_DUAL_SATURN = 4;         // 双环土星皇冠礼花
const STYLE_MOTHER_CHILD = 5;        // 母子连环二次绽放礼花
const STYLE_DOUBLE_HEART = 6;        // 立体双层流光爱心礼花
const STYLE_PINWHEEL = 7;            // 动态旋转螺旋风车礼花
const STYLE_NEW_YEAR_2027 = 8;       // 2027跨年流金数字彩蛋礼花

const SLOT_STYLES = [
  STYLE_BROCADE_WILLOW,     // Slot 0
  STYLE_MOTHER_CHILD,       // Slot 1
  STYLE_DOUBLE_HEART,       // Slot 2
  STYLE_PINWHEEL,           // Slot 3
  STYLE_HORSETAIL,          // Slot 4
  STYLE_DUAL_SATURN,        // Slot 5
  STYLE_DUAL_CHRYSANTHEMUM, // Slot 6
  STYLE_STROBE_PEONY,       // Slot 7
  STYLE_BROCADE_WILLOW,     // Slot 8
  STYLE_NEW_YEAR_2027,      // Slot 9
] as const;

// Aerodynamic drag coefficients calibrated per shell morphology
const STYLE_DRAG_K: Record<number, number> = {
  [STYLE_BROCADE_WILLOW]: 4.15,
  [STYLE_DUAL_CHRYSANTHEMUM]: 5.35,
  [STYLE_STROBE_PEONY]: 6.0,
  [STYLE_HORSETAIL]: 5.8,
  [STYLE_DUAL_SATURN]: 5.2,
  [STYLE_MOTHER_CHILD]: 5.6,
  [STYLE_DOUBLE_HEART]: 6.1,
  [STYLE_PINWHEEL]: 4.75,
  [STYLE_NEW_YEAR_2027]: 7.5, // Snaps crisply into '2027' typography and hovers legibly in mid-air
};

// 3-Band Music Choreography Slot Pools covering the curated repertoire:
const BASS_SLOT_POOL = [1, 0, 4, 8] as const; // Mother-Child, Brocade Willow, Horsetail Waterfall
const MID_SLOT_POOL = [2, 5, 6, 3] as const;  // 3D Double Heart, Dual-Ring Saturn, Chrysanthemum, Pinwheel
const HIGH_SLOT_POOL = [3, 7, 6] as const;    // Spiral Pinwheel, Diamond Strobe Peony, Chrysanthemum
// Ambient auto-show rotation visits every retained specialty shape including 2027 countdown motif
const AMBIENT_SHOW_SEQUENCE = [1, 2, 0, 3, 4, 9, 5, 6, 7, 8] as const;

const GOLDEN_ANGLE = 2.399963229728653;

type FireworkBand = 'bass' | 'mid' | 'high' | 'ambient';

interface LaunchOptions {
  sideBias?: number;
  allowHighZenith?: boolean;
  preferredSlot?: number;
  band?: FireworkBand;
  strength?: number;
  fastLaunch?: boolean;
  isManual?: boolean;
  maxConcurrent?: number;
}

const SHARED_PYRO_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uOrigins[${BURST_SLOTS}];
  uniform vec3 uLaunchStarts[${BURST_SLOTS}];
  uniform vec3 uRights[${BURST_SLOTS}];
  uniform vec3 uUps[${BURST_SLOTS}];
  uniform float uAges[${BURST_SLOTS}];
  uniform vec3 uColorsA[${BURST_SLOTS}];
  uniform vec3 uColorsB[${BURST_SLOTS}];
  uniform float uScales[${BURST_SLOTS}];
  uniform float uDragK[${BURST_SLOTS}];

  void fetchPyroSlot(
    int slot,
    out vec3 origin,
    out vec3 launchStart,
    out vec3 rightV,
    out vec3 upV,
    out vec3 fwdV,
    out float age,
    out vec3 colA,
    out vec3 colB,
    out float bScale,
    out float kDrag
  ) {
    origin = uOrigins[0];
    launchStart = uLaunchStarts[0];
    rightV = uRights[0];
    upV = uUps[0];
    age = uAges[0];
    colA = uColorsA[0];
    colB = uColorsB[0];
    bScale = uScales[0];
    kDrag = uDragK[0];

    for (int i = 1; i < ${BURST_SLOTS}; i++) {
      if (i == slot) {
        origin = uOrigins[i];
        launchStart = uLaunchStarts[i];
        rightV = uRights[i];
        upV = uUps[i];
        age = uAges[i];
        colA = uColorsA[i];
        colB = uColorsB[i];
        bScale = uScales[i];
        kDrag = uDragK[i];
      }
    }
    fwdV = normalize(cross(rightV, upV));
  }

  vec3 toWorldBasis(vec3 localV, vec3 rightV, vec3 upV, vec3 fwdV) {
    return rightV * localV.x + upV * localV.y + fwdV * localV.z;
  }

  // Rising mortar rocket trajectory from behind the distant horizon up to detonation apex
  vec3 evalMortarPos(vec3 launchStart, vec3 origin, float seed, float u) {
    float uc = clamp(u, 0.0, 1.0);
    float easeY = 1.0 - pow(1.0 - uc, 2.15);
    vec3 pos = mix(launchStart, origin, uc);
    pos.y = mix(launchStart.y, origin.y, easeY);
    float wobbleAmp = (1.0 - uc) * sin(uc * 3.14159265) * 0.22;
    pos.x += sin(uc * 19.0 + seed * 5.0) * wobbleAmp;
    pos.z += cos(uc * 19.0 + seed * 5.0) * wobbleAmp;
    return pos;
  }

  // Stage-1 Mother Sub-Shell trajectory for Mother-Child Multi-Break shells
  vec3 evalMotherSubShellPos(vec3 origin, vec3 worldParentDir, float bScale, float t) {
    float dragP = (1.0 - exp(-t * 4.4)) / (1.0 - exp(-4.4));
    vec3 pos = origin + worldParentDir * (dragP * 0.86 * bScale);
    pos.y -= 1.35 * pow(max(0.0, t), 1.6);
    return pos;
  }

  // Stage-2 or Single-Stage Star Ballistic Offset (supports dynamic Tourbillon/Pinwheel spinCurl)
  vec3 evalStarOffset(
    vec3 localDir,
    vec3 localTurb,
    float spinCurl,
    vec3 rightV,
    vec3 upV,
    vec3 fwdV,
    float speed,
    float bScale,
    float gravMul,
    float kDrag,
    float t
  ) {
    vec3 dLocal = localDir;
    if (abs(spinCurl) > 0.001) {
      float ang = spinCurl * pow(max(0.0, t), 0.78);
      float ca = cos(ang);
      float sa = sin(ang);
      dLocal.xy = mat2(ca, -sa, sa, ca) * dLocal.xy;
    }

    vec3 worldDir = toWorldBasis(dLocal, rightV, upV, fwdV);
    vec3 worldTurb = toWorldBasis(localTurb, rightV, upV, fwdV);

    float normDrag = (1.0 - exp(-t * kDrag)) / max(0.22, 1.0 - exp(-kDrag));
    vec3 offset = worldDir * (normDrag * speed * bScale);

    // Drag-damped terminal gravity droop
    offset.y -= gravMul * (2.32 * pow(max(0.0, t), 1.68));

    // Subtle atmospheric breeze & thermal ember micro-curl
    float lateDrift = pow(max(0.0, t), 1.55);
    offset += worldTurb * (lateDrift * 0.075 * bScale);
    offset.x += lateDrift * 0.22 * gravMul;
    return offset;
  }
`;

// ============================================================================
// Pass 0: Ascending Mortar Rocket & Golden Charcoal Climb Trail
// ============================================================================
const rocketVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  ${SHARED_PYRO_GLSL}

  attribute float aSlot;
  attribute float aTrailIdx;
  attribute vec3 aJitter;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vIsHead;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, launchStart, rightV, upV, fwdV, colA, colB;
    float age, bScale, kDrag;
    fetchPyroSlot(slot, origin, launchStart, rightV, upV, fwdV, age, colA, colB, bScale, kDrag);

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
    float sampleU = rawU - aTrailIdx * 0.34;

    if (sampleU <= 0.0 || sampleU > 1.015) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vIsHead = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    vec3 pos = evalMortarPos(launchStart, origin, aSlot, sampleU);
    pos += aJitter * (aTrailIdx * 0.34);
    pos.y -= aTrailIdx * aTrailIdx * 0.52;

    float isHead = step(aTrailIdx, 0.005);
    vIsHead = isHead;

    float postBurstFade = 1.0 - smoothstep(0.98, 1.30, rawU);
    float flicker = 0.72 + 0.28 * sin(uTime * 38.0 + aJitter.x * 41.0 + aTrailIdx * 25.0);

    vec3 headCol = vec3(1.0, 0.95, 0.84) * 1.55;
    vec3 sparkCol = mix(vec3(1.0, 0.84, 0.52), vec3(0.85, 0.42, 0.14), pow(aTrailIdx, 0.8)) * 1.15;
    vColor = mix(sparkCol, headCol, isHead);

    float trailFade = pow(max(0.0, 1.0 - aTrailIdx), 1.65);
    vAlpha = mix(trailFade * flicker * 0.78, 0.98, isHead) * postBurstFade * smoothstep(0.0, 0.06, sampleU);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float ptSize = mix(mix(4.6, 1.6, aTrailIdx), 8.2, isHead);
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
// Pass 1: Detonation Core Flash & Warm Illuminated Shell Smoke Halo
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
    vec3 origin, launchStart, rightV, upV, fwdV, colA, colB;
    float age, bScale, kDrag;
    fetchPyroSlot(slot, origin, launchStart, rightV, upV, fwdV, age, colA, colB, bScale, kDrag);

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
    float ignition = exp(-bAge * 26.0);
    float smokeGlow = exp(-bAge * 6.2) * smoothstep(0.0, 0.05, bAge);

    vec3 shellHue = mix(colA, colB, 0.42);
    vColor = mix(shellHue * 1.05, vec3(1.0, 0.96, 0.88) * 1.75, ignition);
    vAlpha = clamp(ignition * 0.72 + smokeGlow * 0.20, 0.0, 0.9);

    vec4 mvPos = modelViewMatrix * vec4(origin, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float worldRadius = bScale * mix(22.0, 54.0, smoothstep(0.0, 0.36, bAge));
    gl_PointSize = clamp(worldRadius * uPixelRatio * (24.0 / max(12.0, -mvPos.z)), 12.0, 132.0);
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
// Pass 2: Fine Streamer Filament Backbone (6 Packed Attributes)
// ============================================================================
const filamentVertexShader = /* glsl */ `
  ${SHARED_PYRO_GLSL}

  attribute vec4 aParentAndBreak;
  attribute vec4 aTurbAndSpin;
  attribute vec4 aKinematics;
  attribute vec4 aVisuals;
  attribute vec2 aSampleMeta;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    int slot = int(aVisuals.x + 0.5);
    vec3 origin, launchStart, rightV, upV, fwdV, colA, colB;
    float age, bScale, kDrag;
    fetchPyroSlot(slot, origin, launchStart, rightV, upV, fwdV, age, colA, colB, bScale, kDrag);

    if (age < ${LAUNCH_SPLIT.toFixed(2)} || age >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float bAge = (age - ${LAUNCH_SPLIT.toFixed(2)}) / ${(1.0 - LAUNCH_SPLIT).toFixed(2)};
    float speed = aKinematics.x;
    float gravMul = aKinematics.y;
    float trailLen = aKinematics.z;
    float burnLife = max(0.35, aKinematics.w);
    float colorMix = aVisuals.y;
    float trailFrac = aSampleMeta.x;
    float isLead = aSampleMeta.y;
    float subBreakT = aParentAndBreak.w;

    vec3 pos;
    float lifeP;
    float localFlash;

    if (subBreakT > 0.001) {
      vec3 worldParentDir = toWorldBasis(aParentAndBreak.xyz, rightV, upV, fwdV);
      if (bAge < subBreakT) {
        if (isLead < 0.5) {
          vAlpha = 0.0;
          vColor = vec3(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        lifeP = (bAge / subBreakT) * 0.35;
        float mSampleT = mix(bAge, max(0.0, bAge - 0.12), trailFrac);
        pos = evalMotherSubShellPos(origin, worldParentDir, bScale, mSampleT);
        localFlash = exp(-bAge * 14.0);
      } else {
        float childAge = (bAge - subBreakT) / max(0.2, 1.0 - subBreakT);
        lifeP = childAge / burnLife;
        if (lifeP >= 1.0) {
          vAlpha = 0.0;
          vColor = vec3(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float cTrail = trailLen * smoothstep(0.0, 0.14, childAge) * (0.9 + 0.25 * lifeP);
        float cSampleT = mix(childAge, max(0.0, childAge - cTrail), trailFrac);
        vec3 subCenter = evalMotherSubShellPos(origin, worldParentDir, bScale, subBreakT + cSampleT * 0.20);
        pos = subCenter + evalStarOffset(
          position,
          aTurbAndSpin.xyz,
          aTurbAndSpin.w,
          rightV,
          upV,
          fwdV,
          speed * 0.46,
          bScale,
          gravMul,
          kDrag,
          cSampleT
        );
        localFlash = exp(-childAge * 15.0);
      }
    } else {
      lifeP = bAge / burnLife;
      if (lifeP >= 1.0) {
        vAlpha = 0.0;
        vColor = vec3(0.0);
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      float dynTrail = trailLen * smoothstep(0.0, 0.15, bAge) * (0.88 + 0.28 * lifeP);
      float sampleT = mix(bAge, max(0.0, bAge - dynTrail), trailFrac);
      pos = origin + evalStarOffset(
        position,
        aTurbAndSpin.xyz,
        aTurbAndSpin.w,
        rightV,
        upV,
        fwdV,
        speed,
        bScale,
        gravMul,
        kDrag,
        sampleT
      );
      localFlash = exp(-bAge * 14.0);
    }

    vec3 chemCol = mix(colA, colB, colorMix);
    vec3 charcoalGold = vec3(0.94, 0.58, 0.22);
    vec3 deepEmber = vec3(0.65, 0.28, 0.08);

    vec3 wakeCol = mix(chemCol, charcoalGold, smoothstep(0.14, 0.74, trailFrac));
    wakeCol = mix(wakeCol, deepEmber, smoothstep(0.65, 1.0, trailFrac));
    wakeCol = mix(wakeCol, charcoalGold, smoothstep(0.65, 0.96, lifeP) * 0.5);

    float tipHot = pow(max(0.0, 1.0 - trailFrac), 2.6);
    vColor = mix(wakeCol, vec3(1.0, 0.97, 0.90), tipHot * 0.34 + localFlash * 0.36);

    float fadeIn = smoothstep(0.0, 0.03, bAge);
    float fadeOut = 1.0 - smoothstep(0.68, 1.0, lifeP);
    float taper = pow(max(0.0, 1.0 - trailFrac), 1.75);
    vAlpha = fadeIn * fadeOut * taper * 0.40;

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
// ============================================================================
const plumeVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  ${SHARED_PYRO_GLSL}

  attribute vec4 aParentAndBreak;
  attribute vec4 aTurbAndSpin;
  attribute vec4 aKinematics;
  attribute vec4 aVisuals;
  attribute vec2 aSampleMeta;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vIsHead;
  varying float vStrobe;

  void main() {
    int slot = int(aVisuals.x + 0.5);
    vec3 origin, launchStart, rightV, upV, fwdV, colA, colB;
    float age, bScale, kDrag;
    fetchPyroSlot(slot, origin, launchStart, rightV, upV, fwdV, age, colA, colB, bScale, kDrag);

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
    float speed = aKinematics.x;
    float gravMul = aKinematics.y;
    float trailLen = aKinematics.z;
    float burnLife = max(0.35, aKinematics.w);
    float colorMix = aVisuals.y;
    float sparkPhase = aVisuals.z;
    float strobeAmt = aVisuals.w;
    float trailFrac = aSampleMeta.x;
    float isLead = aSampleMeta.y;
    float subBreakT = aParentAndBreak.w;

    float isHead = step(trailFrac, 0.005);
    vIsHead = isHead;

    vec3 pos;
    float lifeP;
    float localFlash;
    float isMotherCarrier = 0.0;

    if (subBreakT > 0.001) {
      vec3 worldParentDir = toWorldBasis(aParentAndBreak.xyz, rightV, upV, fwdV);
      if (bAge < subBreakT) {
        if (isLead < 0.5) {
          vAlpha = 0.0;
          vColor = vec3(0.0);
          vIsHead = 0.0;
          vStrobe = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          return;
        }
        isMotherCarrier = 1.0;
        lifeP = (bAge / subBreakT) * 0.30;
        float mSampleT = mix(bAge, max(0.0, bAge - 0.13), trailFrac);
        pos = evalMotherSubShellPos(origin, worldParentDir, bScale, mSampleT);
        localFlash = exp(-bAge * 12.0);
      } else {
        float childAge = (bAge - subBreakT) / max(0.2, 1.0 - subBreakT);
        lifeP = childAge / burnLife;
        if (lifeP >= 1.0) {
          vAlpha = 0.0;
          vColor = vec3(0.0);
          vIsHead = 0.0;
          vStrobe = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          return;
        }
        float cTrail = trailLen * smoothstep(0.0, 0.14, childAge) * (0.9 + 0.28 * lifeP);
        float cSampleT = mix(childAge, max(0.0, childAge - cTrail), trailFrac);
        vec3 subCenter = evalMotherSubShellPos(origin, worldParentDir, bScale, subBreakT + cSampleT * 0.20);
        pos = subCenter + evalStarOffset(
          position,
          aTurbAndSpin.xyz,
          aTurbAndSpin.w,
          rightV,
          upV,
          fwdV,
          speed * 0.46,
          bScale,
          gravMul,
          kDrag,
          cSampleT
        );
        localFlash = exp(-childAge * 16.0);
      }
    } else {
      lifeP = bAge / burnLife;
      if (lifeP >= 1.0) {
        vAlpha = 0.0;
        vColor = vec3(0.0);
        vIsHead = 0.0;
        vStrobe = 0.0;
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        return;
      }
      float dynTrail = trailLen * smoothstep(0.0, 0.15, bAge) * (0.9 + 0.30 * lifeP);
      float sampleT = mix(bAge, max(0.0, bAge - dynTrail), trailFrac);
      pos = origin + evalStarOffset(
        position,
        aTurbAndSpin.xyz,
        aTurbAndSpin.w,
        rightV,
        upV,
        fwdV,
        speed,
        bScale,
        gravMul,
        kDrag,
        sampleT
      );
      localFlash = exp(-bAge * 13.5);
    }

    // Subtle charcoal spark dispersion along trailing plume wake
    pos += toWorldBasis(aTurbAndSpin.xyz, rightV, upV, fwdV) * (trailFrac * trailFrac * 0.15);

    vec3 chemCol = mix(colA, colB, colorMix);
    vec3 warmGold = vec3(0.98, 0.74, 0.36);
    vec3 copperEmber = vec3(0.76, 0.36, 0.12);

    vec3 headBaseCol = mix(chemCol, warmGold, smoothstep(0.66, 0.96, lifeP) * 0.52);
    if (isMotherCarrier > 0.5) {
      headBaseCol = vec3(1.0, 0.88, 0.62);
    }

    vec3 plumeCol = mix(headBaseCol, warmGold, smoothstep(0.10, 0.60, trailFrac));
    plumeCol = mix(plumeCol, copperEmber, smoothstep(0.54, 1.0, trailFrac));

    // Delayed Pyrotechnic Strobe / Crackling Glitter
    float strobeWindow = smoothstep(0.32, 0.50, lifeP) * (1.0 - smoothstep(0.92, 1.0, lifeP)) * (1.0 - isMotherCarrier);
    float strobeOsc = 0.5 + 0.5 * sin(uTime * (27.0 + fract(sparkPhase) * 9.0) + sparkPhase * 37.0);
    float strobePop = pow(strobeOsc, 9.0) * strobeWindow * strobeAmt;
    vStrobe = strobePop * isHead;

    float headHotness = pow(max(0.0, 1.0 - trailFrac), 3.2);
    vec3 finalCol = mix(
      plumeCol,
      vec3(1.0, 0.98, 0.92),
      headHotness * (0.34 + localFlash * 0.52) + vStrobe * 0.68
    );

    float hdrGain = mix(
      0.92 + headHotness * 0.24,
      1.36 + localFlash * 0.56 + vStrobe * 1.15 + isMotherCarrier * 0.35,
      isHead
    );
    vColor = finalCol * hdrGain;

    float fadeIn = smoothstep(0.0, 0.025, bAge);
    float fadeOut = 1.0 - smoothstep(0.68, 1.0, lifeP);
    float wakeShimmer = 0.78 + 0.22 * sin(uTime * 24.0 + sparkPhase * 19.0 + trailFrac * 14.0);

    float plumeAlpha = pow(max(0.0, 1.0 - trailFrac), 1.48) * 0.44 * wakeShimmer;
    float headTwinkle = mix(1.0, 0.54 + 0.46 * strobeOsc, strobeWindow * strobeAmt * 0.62);
    float headAlpha = clamp(0.95 * headTwinkle + vStrobe * 0.5, 0.0, 1.0);

    vAlpha = fadeIn * fadeOut * mix(plumeAlpha, headAlpha, isHead);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float headSize = mix(6.8, 3.3, lifeP) * (0.88 + 0.22 * min(speed, 1.2)) + vStrobe * 2.5 + isMotherCarrier * 2.2;
    float wakeSize = mix(4.8, 1.55, trailFrac) * mix(1.0, 0.68, lifeP);
    float rawSize = mix(wakeSize, headSize, isHead);

    gl_PointSize = clamp(rawSize * uPixelRatio * (24.0 / max(10.0, -mvPos.z)), 1.25, 12.0);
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

const getThemeFireworkPairs = (theme: TreeThemeConfig): Array<[string, string]> => {
  if (theme.id === 'volt') {
    return [
      ['#FFD27D', '#FFF5DC'], // 0: Imperial Brocade Champagne Gold
      ['#F59E0B', '#FEF08A'], // 1: Rich Amber-Gold & Lemon Spark
      ['#FDA4AF', '#FDE68A'], // 2: Rose-Gold & Champagne Pistil
      ['#6EE7B7', '#FDE68A'], // 3: Aurora Mint-Emerald & Gold Core
      ['#93C5FD', '#FEF3C7'], // 4: Ice-Sapphire & Warm Gold
      ['#FCD34D', '#FFFFFF'], // 5: Pure Crown Gold & Silver Strobe
    ];
  }
  if (theme.id === 'frozen') {
    return [
      ['#7DD3FC', '#FFF8EB'], // 0: Arctic Sapphire-Cyan & Warm Silver
      ['#5EEAD4', '#FDE68A'], // 1: Aurora Teal & Champagne Pistil
      ['#C4B5FD', '#E0F2FE'], // 2: Amethyst Frost & Ice Diamond
      ['#FDA4AF', '#E0F2FE'], // 3: Frost Rose & Glacier Pearl
      ['#FFD485', '#E0F2FE'], // 4: Champagne Gold & Glacier Pistil
      ['#93C5FD', '#FDE047'], // 5: Celestial Blue & Golden Core
    ];
  }
  return [
    ['#FFD27D', '#FFF3D1'], // 0: Pure Imperial Brocade Gold & Warm White-Gold
    ['#5EEAD4', '#FDE68A'], // 1: Aurora Emerald-Cyan + Champagne-Gold Pistil
    ['#FB7185', '#FDE68A'], // 2: Romantic Rose-Coral + Warm Champagne Gold
    ['#7DD3FC', '#FEF3C7'], // 3: Arctic Ice-Cyan + Diamond Pearl
    ['#FBBF24', '#FFE4E6'], // 4: Liquid Amber-Gold + Blush Pearl
    ['#C084FC', '#FDE68A'], // 5: Violet-Orchid + Golden Spark
  ];
};

interface RaySpec {
  lx: number;
  ly: number;
  lz: number;
  px: number;
  py: number;
  pz: number;
  subBreakT: number;
  isClusterLead: number;
  tx: number;
  ty: number;
  tz: number;
  spinCurl: number;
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

const makeRay = (partial: Partial<RaySpec> & { lx: number; ly: number; lz: number; speed: number }): RaySpec => {
  const [tx, ty, tz] = randomUnitVec3();
  return {
    lx: partial.lx,
    ly: partial.ly,
    lz: partial.lz,
    px: partial.px ?? 0,
    py: partial.py ?? 0,
    pz: partial.pz ?? 0,
    subBreakT: partial.subBreakT ?? 0,
    isClusterLead: partial.isClusterLead ?? 1,
    tx: partial.tx ?? tx,
    ty: partial.ty ?? ty,
    tz: partial.tz ?? tz,
    spinCurl: partial.spinCurl ?? 0,
    speed: partial.speed,
    colorMix: partial.colorMix ?? 0.2,
    gravMul: partial.gravMul ?? 0.85,
    trailLen: partial.trailLen ?? 0.25,
    phase: partial.phase ?? Math.random() * Math.PI * 2,
    burnLife: partial.burnLife ?? 0.78 + Math.random() * 0.22,
    strobeAmt: partial.strobeAmt ?? 0.5,
  };
};

/**
 * Generates precision calligraphic dot-matrix + stroke points for '2', '0', '2', '7'
 * in normalized local XY space (X in [-1.30, +1.30], Y in [-0.44, +0.44]).
 */
const sampleDigit2027Points = (digit: '2' | '0' | '7', cx: number, samples: number): Array<[number, number]> => {
  const pts: Array<[number, number]> = [];
  const w = 0.225;
  const h = 0.42;

  if (digit === '0') {
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const x = cx + Math.sign(ca) * Math.pow(Math.abs(ca), 0.86) * w;
      const y = Math.sign(sa) * Math.pow(Math.abs(sa), 0.86) * h;
      pts.push([x, y]);
    }
    return pts;
  }

  if (digit === '2') {
    const archSamples = Math.floor(samples * 0.42);
    const diagSamples = Math.floor(samples * 0.34);
    const baseSamples = samples - archSamples - diagSamples;

    // 1. Upper rounded arch (from 155 deg clockwise over top to -22 deg)
    const aStart = (155 * Math.PI) / 180;
    const aEnd = (-22 * Math.PI) / 180;
    const archCy = h * 0.46;
    const archRx = w * 0.96;
    const archRy = h * 0.52;
    for (let i = 0; i < archSamples; i++) {
      const f = i / Math.max(1, archSamples - 1);
      const a = aStart + (aEnd - aStart) * f;
      pts.push([cx + Math.cos(a) * archRx, archCy + Math.sin(a) * archRy]);
    }

    // 2. Smooth diagonal sweep from right-arch end down to bottom-left corner
    const pDiagStart: [number, number] = [
      cx + Math.cos(aEnd) * archRx,
      archCy + Math.sin(aEnd) * archRy,
    ];
    const pBottomLeft: [number, number] = [cx - w, -h];
    for (let i = 1; i <= diagSamples; i++) {
      const f = i / diagSamples;
      pts.push([
        pDiagStart[0] + (pBottomLeft[0] - pDiagStart[0]) * f,
        pDiagStart[1] + (pBottomLeft[1] - pDiagStart[1]) * f,
      ]);
    }

    // 3. Crisp horizontal base bar
    for (let i = 1; i <= baseSamples; i++) {
      const f = i / baseSamples;
      pts.push([cx - w + 2 * w * f, -h]);
    }
    return pts;
  }

  // Digit '7': refined typographic left serif tick + crisp horizontal crown bar + graceful diagonal stem
  const serifSamples = Math.max(4, Math.floor(samples * 0.12));
  const barSamples = Math.floor(samples * 0.34);
  const stemSamples = samples - serifSamples - barSamples;

  // 1. Classic vertical top-left serif tick
  for (let i = 0; i < serifSamples; i++) {
    const f = i / Math.max(1, serifSamples - 1);
    pts.push([cx - w, h * (0.74 + 0.26 * f)]);
  }

  // 2. Crisp horizontal top bar
  for (let i = 1; i <= barSamples; i++) {
    const f = i / barSamples;
    pts.push([cx - w + 2 * w * f, h]);
  }

  // 3. Clean angled stem sweeping from top-right (+w, +h) down to (-0.22*w, -h)
  for (let i = 1; i <= stemSamples; i++) {
    const f = i / stemSamples;
    const xLinear = cx + w + (-w * 1.22) * f;
    const subtleCurve = -Math.sin(f * Math.PI) * (w * 0.08);
    const y = h - 2 * h * f;
    pts.push([xLinear + subtleCurve, y]);
  }

  return pts;
};

/**
 * Builds the 9 curated pyrotechnic shell morphologies with realistic 3D depth,
 * multi-break parent vectors, rotational curl, and delayed strobe glitters.
 */
const buildBurstRays = (style: number, count: number): RaySpec[] => {
  const rays: RaySpec[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  // --------------------------------------------------------------------------
  // 0: IMPERIAL BROCADE GOLDEN WILLOW (锦冠金柳)
  // --------------------------------------------------------------------------
  if (style === STYLE_BROCADE_WILLOW) {
    const canopyCount = Math.floor(count * 0.78);
    const coreCount = count - canopyCount;
    for (let i = 0; i < canopyCount; i++) {
      const u = (i + 0.5) / canopyCount;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.08;
      const theta = goldenAngle * i + (Math.random() - 0.5) * 0.14;
      rays.push(
        makeRay({
          lx: Math.sin(phi) * Math.cos(theta),
          ly: Math.cos(phi),
          lz: Math.sin(phi) * Math.sin(theta),
          speed: 0.84 + Math.random() * 0.30,
          colorMix: Math.random() * 0.35,
          gravMul: 1.56 + Math.random() * 0.30,
          trailLen: 0.40 + Math.random() * 0.10,
          strobeAmt: 0.50 + Math.random() * 0.35,
        })
      );
    }
    for (let i = 0; i < coreCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      rays.push(
        makeRay({
          lx,
          ly,
          lz,
          speed: 0.36 + Math.random() * 0.32,
          colorMix: 0.75 + Math.random() * 0.25,
          gravMul: 1.28,
          trailLen: 0.28,
          strobeAmt: 0.72,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 1: DUAL-PISTIL AURORA CHRYSANTHEMUM (双芯流光牡丹菊)
  // --------------------------------------------------------------------------
  if (style === STYLE_DUAL_CHRYSANTHEMUM) {
    const outerCount = Math.floor(count * 0.64);
    const pistilCount = Math.floor(count * 0.28);
    const sparkCount = count - outerCount - pistilCount;

    for (let i = 0; i < outerCount; i++) {
      const u = (i + 0.5) / outerCount;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.06;
      const theta = goldenAngle * i;
      rays.push(
        makeRay({
          lx: Math.sin(phi) * Math.cos(theta),
          ly: Math.cos(phi),
          lz: Math.sin(phi) * Math.sin(theta),
          speed: 0.96 + (Math.random() - 0.5) * 0.12,
          colorMix: 0.04 + Math.random() * 0.16,
          gravMul: 0.86,
          trailLen: 0.30,
          strobeAmt: 0.45,
        })
      );
    }
    for (let i = 0; i < pistilCount; i++) {
      const u = (i + 0.5) / pistilCount;
      const phi = Math.acos(1 - 2 * u);
      const theta = goldenAngle * i + 1.2;
      rays.push(
        makeRay({
          lx: Math.sin(phi) * Math.cos(theta),
          ly: Math.cos(phi),
          lz: Math.sin(phi) * Math.sin(theta),
          speed: 0.54 + (Math.random() - 0.5) * 0.08,
          colorMix: 0.84 + Math.random() * 0.16,
          gravMul: 0.74,
          trailLen: 0.23,
          strobeAmt: 0.65,
        })
      );
    }
    for (let i = 0; i < sparkCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      rays.push(
        makeRay({
          lx,
          ly,
          lz,
          speed: 0.24 + Math.random() * 0.22,
          colorMix: 0.92,
          gravMul: 0.62,
          trailLen: 0.16,
          strobeAmt: 0.90,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 2: COLOR-CHANGING DIAMOND STROBE PEONY (变色银闪牡丹)
  // --------------------------------------------------------------------------
  if (style === STYLE_STROBE_PEONY) {
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.07;
      const theta = goldenAngle * i + (Math.random() - 0.5) * 0.12;
      const isInner = i % 4 === 0;
      rays.push(
        makeRay({
          lx: Math.sin(phi) * Math.cos(theta),
          ly: Math.cos(phi),
          lz: Math.sin(phi) * Math.sin(theta),
          speed: isInner ? 0.58 + Math.random() * 0.16 : 0.98 + (Math.random() - 0.5) * 0.14,
          colorMix: isInner ? 0.80 + Math.random() * 0.20 : Math.random() * 0.26,
          gravMul: 0.74,
          trailLen: isInner ? 0.20 : 0.25,
          strobeAmt: 0.92 + Math.random() * 0.08,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 3: HIGH-ALTITUDE GOLDEN HORSETAIL WATERFALL (高空金瀑马尾礼花)
  // --------------------------------------------------------------------------
  if (style === STYLE_HORSETAIL) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
      const radialSpread = 0.22 + Math.pow(Math.random(), 0.75) * 0.54;
      const upwardToss = 0.25 + Math.random() * 0.52;
      const lx = Math.cos(a) * radialSpread;
      const ly = upwardToss;
      const lz = Math.sin(a) * radialSpread;
      const len = Math.hypot(lx, ly, lz) || 1;

      rays.push(
        makeRay({
          lx: lx / len,
          ly: ly / len,
          lz: lz / len,
          speed: 0.36 + Math.random() * 0.30,
          colorMix: 0.65 + Math.random() * 0.35,
          gravMul: 2.38 + Math.random() * 0.42,
          trailLen: 0.48 + Math.random() * 0.12,
          burnLife: 0.82 + Math.random() * 0.18,
          strobeAmt: 0.58 + Math.random() * 0.35,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 4: DUAL-RING CROSS-TILTED SATURN CROWN (双环土星皇冠礼花)
  // --------------------------------------------------------------------------
  if (style === STYLE_DUAL_SATURN) {
    const ring1Count = Math.floor(count * 0.40);
    const ring2Count = Math.floor(count * 0.34);
    const planetCount = count - ring1Count - ring2Count;

    for (let i = 0; i < ring1Count; i++) {
      const a = (i / ring1Count) * Math.PI * 2;
      const tilt = 0.38;
      rays.push(
        makeRay({
          lx: Math.cos(a),
          ly: Math.sin(a) * Math.cos(tilt),
          lz: Math.sin(a) * Math.sin(tilt),
          speed: 1.08 + (Math.random() - 0.5) * 0.04,
          colorMix: 0.06 + Math.random() * 0.14,
          gravMul: 0.52,
          trailLen: 0.24,
          strobeAmt: 0.72,
        })
      );
    }

    for (let i = 0; i < ring2Count; i++) {
      const a = (i / ring2Count) * Math.PI * 2;
      const tilt = -0.46;
      const roll = 0.52;
      const rx = Math.cos(a);
      const ry = Math.sin(a) * Math.cos(tilt);
      const rz = Math.sin(a) * Math.sin(tilt);
      rays.push(
        makeRay({
          lx: rx * Math.cos(roll) - ry * Math.sin(roll),
          ly: rx * Math.sin(roll) + ry * Math.cos(roll),
          lz: rz,
          speed: 0.86 + (Math.random() - 0.5) * 0.04,
          colorMix: 0.84 + Math.random() * 0.16,
          gravMul: 0.50,
          trailLen: 0.22,
          strobeAmt: 0.76,
        })
      );
    }

    for (let i = 0; i < planetCount; i++) {
      const u = (i + 0.5) / planetCount;
      const phi = Math.acos(1 - 2 * u);
      const theta = goldenAngle * i;
      rays.push(
        makeRay({
          lx: Math.sin(phi) * Math.cos(theta),
          ly: Math.cos(phi),
          lz: Math.sin(phi) * Math.sin(theta),
          speed: 0.44 + (Math.random() - 0.5) * 0.08,
          colorMix: 0.55 + Math.random() * 0.35,
          gravMul: 0.58,
          trailLen: 0.20,
          strobeAmt: 0.65,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 5: MOTHER-CHILD MULTI-BREAK SHELL (母子连环二次绽放礼花)
  // --------------------------------------------------------------------------
  if (style === STYLE_MOTHER_CHILD) {
    const numSubShells = 8;
    const raysPerSub = Math.floor(count / numSubShells);

    const subDirs: Array<[number, number, number]> = [[0.04, 0.72, 0.08]];
    for (let c = 0; c < numSubShells - 1; c++) {
      const a = (c / (numSubShells - 1)) * Math.PI * 2 + 0.22;
      const lx = Math.cos(a) * 0.92;
      const ly = Math.sin(a) * 0.78 + 0.14;
      const lz = Math.sin(a * 2.0) * 0.28;
      const len = Math.hypot(lx, ly, lz) || 1;
      subDirs.push([lx / len, ly / len, lz / len]);
    }

    for (let sIdx = 0; sIdx < count; sIdx++) {
      const cIdx = Math.min(numSubShells - 1, Math.floor(sIdx / raysPerSub));
      const localInCluster = sIdx - cIdx * raysPerSub;
      const clusterSize =
        cIdx === numSubShells - 1 ? count - (numSubShells - 1) * raysPerSub : raysPerSub;

      const [px, py, pz] = subDirs[cIdx];
      const subBreakT = 0.21 + cIdx * 0.015;

      const u = (localInCluster + 0.5) / clusterSize;
      const phi = Math.acos(1 - 2 * u) + (Math.random() - 0.5) * 0.08;
      const theta = goldenAngle * localInCluster;

      rays.push(
        makeRay({
          lx: Math.sin(phi) * Math.cos(theta),
          ly: Math.cos(phi),
          lz: Math.sin(phi) * Math.sin(theta),
          px,
          py,
          pz,
          subBreakT,
          isClusterLead: localInCluster === 0 ? 1.0 : 0.0,
          speed: 0.88 + (Math.random() - 0.5) * 0.18,
          colorMix: cIdx % 2 === 0 ? 0.08 + Math.random() * 0.22 : 0.78 + Math.random() * 0.22,
          gravMul: 0.78,
          trailLen: 0.26,
          burnLife: 0.80 + Math.random() * 0.20,
          strobeAmt: 0.84,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 6: 3D SCULPTED DOUBLE-LAYER ROMANTIC HEART (立体双层流光爱心礼花)
  // --------------------------------------------------------------------------
  if (style === STYLE_DOUBLE_HEART) {
    const outerCount = Math.floor(count * 0.58);
    const innerCount = Math.floor(count * 0.28);
    const coreCount = count - outerCount - innerCount;

    for (let i = 0; i < outerCount; i++) {
      const a = (i / outerCount) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(a), 3);
      const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      const nx = hx / 15.8;
      const ny = (hy + 2.2) / 15.8;
      const nz = (Math.random() - 0.5) * 0.16 + Math.sin(a * 2.0) * 0.08;
      const mag = Math.hypot(nx, ny, nz) || 1;
      rays.push(
        makeRay({
          lx: nx / mag,
          ly: ny / mag,
          lz: nz / mag,
          speed: mag * (1.02 + (Math.random() - 0.5) * 0.035),
          colorMix: 0.04 + Math.random() * 0.16,
          gravMul: 0.34,
          trailLen: 0.20,
          strobeAmt: 0.62,
        })
      );
    }

    for (let i = 0; i < innerCount; i++) {
      const a = (i / innerCount) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(a), 3);
      const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      const nx = hx / 15.8;
      const ny = (hy + 2.2) / 15.8;
      const nz = (Math.random() - 0.5) * 0.12;
      const mag = Math.hypot(nx, ny, nz) || 1;
      rays.push(
        makeRay({
          lx: nx / mag,
          ly: ny / mag,
          lz: nz / mag,
          speed: mag * (0.58 + (Math.random() - 0.5) * 0.035),
          colorMix: 0.85 + Math.random() * 0.15,
          gravMul: 0.30,
          trailLen: 0.18,
          strobeAmt: 0.78,
        })
      );
    }

    for (let i = 0; i < coreCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      rays.push(
        makeRay({
          lx,
          ly,
          lz: lz * 0.4,
          speed: 0.18 + Math.random() * 0.22,
          colorMix: 0.92,
          gravMul: 0.38,
          trailLen: 0.14,
          strobeAmt: 0.9,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 7: DYNAMIC ROTATING 5-ARM SPIRAL PINWHEEL / TOURBILLON (动态螺旋风车礼花)
  // --------------------------------------------------------------------------
  if (style === STYLE_PINWHEEL) {
    const arms = 5;
    const armTotal = Math.floor(count * 0.86);
    const hubCount = count - armTotal;

    for (let i = 0; i < armTotal; i++) {
      const arm = i % arms;
      const rank = Math.floor(i / arms) / Math.ceil(armTotal / arms);
      const theta = (arm * Math.PI * 2) / arms + rank * 1.65;
      const r = 0.20 + rank * 0.94;
      const px = Math.cos(theta) * r;
      const py = Math.sin(theta) * r;
      const pz = (Math.random() - 0.5) * 0.14;
      const mag = Math.hypot(px, py, pz) || 1;

      rays.push(
        makeRay({
          lx: px / mag,
          ly: py / mag,
          lz: pz / mag,
          spinCurl: 2.45,
          speed: mag,
          colorMix: rank * 0.88,
          gravMul: 0.44,
          trailLen: 0.30,
          strobeAmt: 0.72,
        })
      );
    }

    for (let i = 0; i < hubCount; i++) {
      const [lx, ly, lz] = randomUnitVec3();
      rays.push(
        makeRay({
          lx,
          ly,
          lz: lz * 0.4,
          spinCurl: -2.1,
          speed: 0.18 + Math.random() * 0.22,
          colorMix: 0.92,
          gravMul: 0.42,
          trailLen: 0.18,
          strobeAmt: 0.88,
        })
      );
    }
    return rays;
  }

  // --------------------------------------------------------------------------
  // 8: '2027' NEW YEAR LUMINOUS COUNTDOWN MOTIF SHELL (2027跨年流金数字彩蛋礼花)
  // --------------------------------------------------------------------------
  const glyphSamplesPerDigit = 62; // 4 * 62 = 248 crisp glyph stars + 52 surrounding celebratory sparks
  const digits: Array<{ ch: '2' | '0' | '7'; cx: number; mix: number }> = [
    { ch: '2', cx: -0.96, mix: 0.12 },
    { ch: '0', cx: -0.32, mix: 0.82 },
    { ch: '2', cx: 0.32, mix: 0.18 },
    { ch: '7', cx: 0.96, mix: 0.86 },
  ];

  for (const d of digits) {
    const pts = sampleDigit2027Points(d.ch, d.cx, glyphSamplesPerDigit);
    for (let i = 0; i < pts.length; i++) {
      const [gx, gy] = pts[i];
      const gz = (Math.random() - 0.5) * 0.035;
      const mag = Math.hypot(gx, gy, gz) || 1;
      rays.push(
        makeRay({
          lx: gx / mag,
          ly: gy / mag,
          lz: gz / mag,
          tx: (Math.random() - 0.5) * 0.15,
          ty: (Math.random() - 0.5) * 0.15,
          tz: (Math.random() - 0.5) * 0.15,
          speed: mag * 0.92,
          colorMix: d.mix + (Math.random() - 0.5) * 0.1,
          gravMul: 0.14, // Holds crisp '2027' banner alignment steadily in the upper sky
          trailLen: 0.09, // Short clean spark wake so digits stay razor-legible
          burnLife: 0.90 + Math.random() * 0.10,
          strobeAmt: 0.72,
        })
      );
    }
  }

  const haloRem = Math.max(0, count - rays.length);
  for (let i = 0; i < haloRem; i++) {
    const a = (i / Math.max(1, haloRem)) * Math.PI * 2;
    const rx = Math.cos(a) * 1.38 + (Math.random() - 0.5) * 0.15;
    const ry = Math.sin(a) * 0.74 + (Math.random() - 0.5) * 0.15;
    const rz = (Math.random() - 0.5) * 0.25;
    const mag = Math.hypot(rx, ry, rz) || 1;
    rays.push(
      makeRay({
        lx: rx / mag,
        ly: ry / mag,
        lz: rz / mag,
        speed: mag * (0.95 + Math.random() * 0.15),
        colorMix: i % 2 === 0 ? 0.08 : 0.92,
        gravMul: 0.48,
        trailLen: 0.18,
        burnLife: 0.72 + Math.random() * 0.25,
        strobeAmt: 0.95,
      })
    );
  }

  return rays.slice(0, count);
};

// Module-scope reusable scratch vectors (zero GC inside render loop)
const _originTmp = new THREE.Vector3();
const _launchStartTmp = new THREE.Vector3();
const _fwdTmp = new THREE.Vector3();
const _rightTmp = new THREE.Vector3();
const _upTmp = new THREE.Vector3();
const _camDirTmp = new THREE.Vector3();
const _toOriginTmp = new THREE.Vector3();
const _ndcTmp = new THREE.Vector3();
const _treeBaseNdc = new THREE.Vector3();
const _treeTopNdc = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

export const EncoreFireworks: React.FC<EncoreFireworksProps> = ({ busRef, theme }) => {
  const { camera } = useThree();

  const slotAgesRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS));
  const slotLaunchDursRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS).fill(0.50));
  const slotBloomDursRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS).fill(2.85));
  const slotRollsRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS));

  const ambientSeqCursorRef = useRef(0);
  const sectorCursorRef = useRef(0);
  const bandCursorsRef = useRef({ bass: 0, mid: 0, high: 0 });
  const flankSignRef = useRef(1);
  const autoTimerRef = useRef(1.5);
  const musicIdleTimerRef = useRef(3.2);
  const bassCooldownRef = useRef(0);
  const midCooldownRef = useRef(0);
  const highCooldownRef = useRef(0);
  const globalCooldownRef = useRef(0);
  const climaxCooldownRef = useRef(0);
  const finale2027CooldownRef = useRef(6.5);
  const meteorHighCooldownRef = useRef(0);
  const lastManualNonceRef = useRef(0);
  const manualVolleyToggleRef = useRef(0);
  const openingSaluteFiredRef = useRef(false);
  const lastReplayNonceRef = useRef(0);
  const queuedVolleyRef = useRef<Array<{ delay: number; options: LaunchOptions }>>([]);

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

  // Build static 6-attribute packed GPU BufferGeometries for the 10 curated pyrotechnic slots
  const { rocketGeo, flashGeo, filamentGeo, plumeGeo } = useMemo(() => {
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

    const flPos = new Float32Array(BURST_SLOTS * 3);
    const flSlots = new Float32Array(BURST_SLOTS);
    for (let s = 0; s < BURST_SLOTS; s++) {
      flSlots[s] = s;
    }
    const flGeo = new THREE.BufferGeometry();
    flGeo.setAttribute('position', new THREE.BufferAttribute(flPos, 3));
    flGeo.setAttribute('aSlot', new THREE.BufferAttribute(flSlots, 1));

    const lLocalDirs = new Float32Array(TOTAL_LINE_VERTS * 3);
    const lParentBreak = new Float32Array(TOTAL_LINE_VERTS * 4);
    const lTurbSpin = new Float32Array(TOTAL_LINE_VERTS * 4);
    const lKinematics = new Float32Array(TOTAL_LINE_VERTS * 4);
    const lVisuals = new Float32Array(TOTAL_LINE_VERTS * 4);
    const lSampleMeta = new Float32Array(TOTAL_LINE_VERTS * 2);

    const pLocalDirs = new Float32Array(TOTAL_PLUME_POINTS * 3);
    const pParentBreak = new Float32Array(TOTAL_PLUME_POINTS * 4);
    const pTurbSpin = new Float32Array(TOTAL_PLUME_POINTS * 4);
    const pKinematics = new Float32Array(TOTAL_PLUME_POINTS * 4);
    const pVisuals = new Float32Array(TOTAL_PLUME_POINTS * 4);
    const pSampleMeta = new Float32Array(TOTAL_PLUME_POINTS * 2);

    let lIdx = 0;
    let pIdx = 0;

    for (let s = 0; s < BURST_SLOTS; s++) {
      const rays = buildBurstRays(SLOT_STYLES[s], RAYS_PER_BURST);
      for (let r = 0; r < rays.length; r++) {
        const ray = rays[r];

        for (let smp = 0; smp < PLUME_SAMPLES; smp++) {
          const frac = smp === 0 ? 0.0 : Math.pow(smp / (PLUME_SAMPLES - 1), 1.18);
          pLocalDirs[pIdx * 3] = ray.lx;
          pLocalDirs[pIdx * 3 + 1] = ray.ly;
          pLocalDirs[pIdx * 3 + 2] = ray.lz;

          pParentBreak[pIdx * 4] = ray.px;
          pParentBreak[pIdx * 4 + 1] = ray.py;
          pParentBreak[pIdx * 4 + 2] = ray.pz;
          pParentBreak[pIdx * 4 + 3] = ray.subBreakT;

          pTurbSpin[pIdx * 4] = ray.tx;
          pTurbSpin[pIdx * 4 + 1] = ray.ty;
          pTurbSpin[pIdx * 4 + 2] = ray.tz;
          pTurbSpin[pIdx * 4 + 3] = ray.spinCurl;

          pKinematics[pIdx * 4] = ray.speed;
          pKinematics[pIdx * 4 + 1] = ray.gravMul;
          pKinematics[pIdx * 4 + 2] = ray.trailLen;
          pKinematics[pIdx * 4 + 3] = ray.burnLife;

          pVisuals[pIdx * 4] = s;
          pVisuals[pIdx * 4 + 1] = ray.colorMix;
          pVisuals[pIdx * 4 + 2] = ray.phase;
          pVisuals[pIdx * 4 + 3] = ray.strobeAmt;

          pSampleMeta[pIdx * 2] = frac;
          pSampleMeta[pIdx * 2 + 1] = ray.isClusterLead;
          pIdx++;
        }

        for (let seg = 0; seg < LINE_SEGMENTS; seg++) {
          const f0 = seg / LINE_SEGMENTS;
          const f1 = (seg + 1) / LINE_SEGMENTS;
          for (let end = 0; end < 2; end++) {
            lLocalDirs[lIdx * 3] = ray.lx;
            lLocalDirs[lIdx * 3 + 1] = ray.ly;
            lLocalDirs[lIdx * 3 + 2] = ray.lz;

            lParentBreak[lIdx * 4] = ray.px;
            lParentBreak[lIdx * 4 + 1] = ray.py;
            lParentBreak[lIdx * 4 + 2] = ray.pz;
            lParentBreak[lIdx * 4 + 3] = ray.subBreakT;

            lTurbSpin[lIdx * 4] = ray.tx;
            lTurbSpin[lIdx * 4 + 1] = ray.ty;
            lTurbSpin[lIdx * 4 + 2] = ray.tz;
            lTurbSpin[lIdx * 4 + 3] = ray.spinCurl;

            lKinematics[lIdx * 4] = ray.speed;
            lKinematics[lIdx * 4 + 1] = ray.gravMul;
            lKinematics[lIdx * 4 + 2] = ray.trailLen;
            lKinematics[lIdx * 4 + 3] = ray.burnLife;

            lVisuals[lIdx * 4] = s;
            lVisuals[lIdx * 4 + 1] = ray.colorMix;
            lVisuals[lIdx * 4 + 2] = ray.phase;
            lVisuals[lIdx * 4 + 3] = ray.strobeAmt;

            lSampleMeta[lIdx * 2] = end === 0 ? f0 : f1;
            lSampleMeta[lIdx * 2 + 1] = ray.isClusterLead;
            lIdx++;
          }
        }
      }
    }

    const fGeo = new THREE.BufferGeometry();
    fGeo.setAttribute('position', new THREE.BufferAttribute(lLocalDirs, 3));
    fGeo.setAttribute('aParentAndBreak', new THREE.BufferAttribute(lParentBreak, 4));
    fGeo.setAttribute('aTurbAndSpin', new THREE.BufferAttribute(lTurbSpin, 4));
    fGeo.setAttribute('aKinematics', new THREE.BufferAttribute(lKinematics, 4));
    fGeo.setAttribute('aVisuals', new THREE.BufferAttribute(lVisuals, 4));
    fGeo.setAttribute('aSampleMeta', new THREE.BufferAttribute(lSampleMeta, 2));

    const plGeo = new THREE.BufferGeometry();
    plGeo.setAttribute('position', new THREE.BufferAttribute(pLocalDirs, 3));
    plGeo.setAttribute('aParentAndBreak', new THREE.BufferAttribute(pParentBreak, 4));
    plGeo.setAttribute('aTurbAndSpin', new THREE.BufferAttribute(pTurbSpin, 4));
    plGeo.setAttribute('aKinematics', new THREE.BufferAttribute(pKinematics, 4));
    plGeo.setAttribute('aVisuals', new THREE.BufferAttribute(pVisuals, 4));
    plGeo.setAttribute('aSampleMeta', new THREE.BufferAttribute(pSampleMeta, 2));

    return { rocketGeo: rGeo, flashGeo: flGeo, filamentGeo: fGeo, plumeGeo: plGeo };
  }, []);

  const sharedUniforms = useMemo(() => {
    const origins = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, 8, -22));
    const launchStarts = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, -4.5, -22));
    const rights = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(1, 0, 0));
    const ups = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, 1, 0));
    const ages = Array.from({ length: BURST_SLOTS }, () => 0);
    const colorsA = Array.from({ length: BURST_SLOTS }, () => new THREE.Color('#FFD27D'));
    const colorsB = Array.from({ length: BURST_SLOTS }, () => new THREE.Color('#FFF3D1'));
    const scales = Array.from({ length: BURST_SLOTS }, () => 4.6);
    const dragK = Array.from({ length: BURST_SLOTS }, (_, i) => STYLE_DRAG_K[SLOT_STYLES[i]] ?? 5.4);

    const initPR = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1;
    const base = {
      uTime: { value: 0 },
      uOrigins: { value: origins },
      uLaunchStarts: { value: launchStarts },
      uRights: { value: rights },
      uUps: { value: ups },
      uAges: { value: ages },
      uColorsA: { value: colorsA },
      uColorsB: { value: colorsB },
      uScales: { value: scales },
      uDragK: { value: dragK },
    };

    return {
      rocketUniforms: { ...base, uPixelRatio: { value: initPR } },
      flashUniforms: { ...base, uPixelRatio: { value: initPR } },
      filamentUniforms: { ...base },
      plumeUniforms: { ...base, uPixelRatio: { value: initPR } },
      origins,
      launchStarts,
      rights,
      ups,
      ages,
      colorsA,
      colorsB,
      scales,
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

  const countActiveShells = (): number => {
    let active = 0;
    for (let i = 0; i < BURST_SLOTS; i++) {
      if (slotAgesRef.current[i] > 0.001 && slotAgesRef.current[i] < 0.78) {
        active++;
      }
    }
    return active;
  };

  const isFarFromActiveBursts = (candidate: THREE.Vector3, minDist: number): boolean => {
    const minSq = minDist * minDist;
    for (let i = 0; i < BURST_SLOTS; i++) {
      if (slotAgesRef.current[i] > 0.001 && slotAgesRef.current[i] < 0.80) {
        if (sharedUniforms.origins[i].distanceToSquared(candidate) < minSq) {
          return false;
        }
      }
    }
    return true;
  };

  /**
   * Computes a balanced 360-degree 3D sky detonation position that:
   * 1) Spreads fireworks organically around the entire 3D night sky (front vistas,
   *    wide left/right wings, high upper-crown sky, and rear 360-degree surround),
   * 2) Strictly prevents ANY foreground occlusion between the camera and the tree,
   * 3) Strictly projects against the active camera NDC to avoid overlapping the
   *    Christmas tree cone + crystal star topper silhouette,
   * 4) Maintains generous 3D distance between concurrent bursts so the sky stays airy.
   */
  const computeBalanced3DSkyOrigin = (
    opts: LaunchOptions,
    is2027: boolean,
    isHorsetail: boolean
  ): void => {
    const camHorizDist = Math.max(8.5, Math.hypot(camera.position.x, camera.position.z));
    const camAz = Math.atan2(camera.position.z, camera.position.x);
    const camBackAz = camAz + Math.PI; // Direction looking past the tree into the forward sky

    camera.getWorldDirection(_camDirTmp);
    _treeBaseNdc.set(0, -5.6, 0).project(camera);
    _treeTopNdc.set(0, 8.1, 0).project(camera);

    const treeCenterX = (_treeBaseNdc.x + _treeTopNdc.x) * 0.5;
    const treeTopY = Math.max(_treeBaseNdc.y, _treeTopNdc.y);
    const camDist3D = Math.max(9.0, camera.position.length());
    const treeHalfWidthNdc = THREE.MathUtils.clamp(9.6 / camDist3D, 0.34, 0.54);

    for (let attempt = 0; attempt < 6; attempt++) {
      sectorCursorRef.current += 1;
      const stepIdx = sectorCursorRef.current;

      let az: number;
      let dist: number;
      let apexY: number;

      if (opts.sideBias !== undefined) {
        // Explicit directional bias (opening salute, manual volley, or 2027 banner):
        // Map sideBias (-1..+1) onto camera-relative 3D sky arc with depth variation
        flankSignRef.current = opts.sideBias >= 0 ? 1 : -1;
        const angularOffset = opts.sideBias * 0.84 + (Math.random() - 0.5) * 0.14;
        // In world XZ: increasing angle from camBackAz by -angularOffset moves to camera-right
        az = camBackAz - angularOffset;
        dist = is2027 ? 21.5 + Math.random() * 3.0 : 21.0 + Math.random() * 9.5;
        apexY = opts.allowHighZenith
          ? 10.6 + Math.random() * 2.0
          : is2027
            ? 7.2 + Math.random() * 1.8
            : isHorsetail
              ? 8.4 + Math.random() * 2.2
              : 5.6 + Math.random() * 4.8;
      } else if (is2027) {
        // '2027' countdown shell always blooms in a clear upper-left or upper-right camera vista
        flankSignRef.current *= -1;
        const side = flankSignRef.current;
        az = camBackAz - side * (0.64 + Math.random() * 0.22);
        dist = 21.5 + Math.random() * 3.5;
        apexY = 7.2 + Math.random() * 1.8;
      } else {
        // Full 360-degree golden-angle distribution around the entire 3D night sky:
        // ~76% populate the wide 230-degree panoramic forward & peripheral wings so the active view
        // feels lively and balanced, while ~24% populate the deep rear 130-degree hemisphere so
        // orbiting 360 degrees reveals serene blooms all around the night sky!
        const goldenFrac = ((stepIdx * 0.61803398875) % 1 + 1) % 1;
        const useRearSurround = !opts.isManual && stepIdx % 4 === 3;

        if (useRearSurround) {
          const rearSpread = (goldenFrac - 0.5) * 2.1; // +/- ~60 deg behind camera
          az = camAz + rearSpread;
          dist = Math.max(27.5, camHorizDist + 13.0 + Math.random() * 7.5);
          apexY = 6.2 + Math.random() * 5.8;
        } else {
          // Wide 230-degree panoramic sky arc (+/- 115 deg around forward vista)
          const panoAngle = (goldenFrac - 0.5) * 4.02;
          az = camBackAz - panoAngle;
          dist = 20.5 + ((stepIdx * 37) % 11) * 1.2 + Math.random() * 2.4; // 20.5 .. 34.9
          apexY = isHorsetail
            ? 8.2 + Math.random() * 2.8
            : 4.8 + ((stepIdx * 23) % 7) * 0.95 + Math.random() * 1.4; // 4.8 .. 11.9
        }
      }

      // Guard 1: Strict Foreground Corridor Protection
      // Never allow any shell to detonate between the active camera and the Christmas tree
      const cosToCam = Math.cos(az - camAz);
      if (cosToCam > 0.22 && dist < camHorizDist + 12.5) {
        if (cosToCam > 0.56) {
          dist = camHorizDist + 13.5 + Math.random() * 6.0;
        } else {
          // Deflect smoothly into wide 90-degree peripheral side sky
          const sideSign = Math.sin(az - camAz) >= 0 ? 1 : -1;
          az = camAz + sideSign * (Math.PI * 0.54 + Math.random() * 0.25);
          dist = Math.max(22.5, dist);
        }
      }

      _originTmp.set(Math.cos(az) * dist, apexY, Math.sin(az) * dist);

      // Guard 2: Active Camera Screen-Space (NDC) Christmas Tree Silhouette Exclusion
      _toOriginTmp.copy(_originTmp).sub(camera.position);
      if (_toOriginTmp.dot(_camDirTmp) > 2.0) {
        _ndcTmp.copy(_originTmp).project(camera);

        // Conical exclusion margin: wider near tree base, narrower near star topper, + bloom safety pad
        const yNorm = THREE.MathUtils.clamp(
          (_ndcTmp.y - _treeBaseNdc.y) / Math.max(0.25, treeTopY - _treeBaseNdc.y),
          0,
          1.2
        );
        const exclusionHalfW = THREE.MathUtils.lerp(
          treeHalfWidthNdc * 1.12,
          treeHalfWidthNdc * 0.68,
          THREE.MathUtils.clamp(yNorm, 0, 1)
        );
        const verticalClearTop = treeTopY + (isHorsetail ? 0.24 : 0.16);

        if (Math.abs(_ndcTmp.x - treeCenterX) < exclusionHalfW && _ndcTmp.y < verticalClearTop) {
          const canLiftAboveCrown =
            !isHorsetail &&
            !is2027 &&
            (Boolean(opts.allowHighZenith) || stepIdx % 5 === 0) &&
            verticalClearTop < 0.66;

          if (canLiftAboveCrown) {
            // Lift cleanly into the high open zenith sky above the crystal star topper
            for (let lift = 0; lift < 5; lift++) {
              apexY += 2.1;
              _originTmp.y = apexY;
              _ndcTmp.copy(_originTmp).project(camera);
              if (_ndcTmp.y >= verticalClearTop) break;
            }
          }

          // If still overlapping the tree corridor (or not lifting), deflect azimuth into open left/right sky
          if (Math.abs(_ndcTmp.x - treeCenterX) < exclusionHalfW && _ndcTmp.y < verticalClearTop) {
            const deflectDir =
              opts.sideBias !== undefined
                ? opts.sideBias >= 0
                  ? 1
                  : -1
                : _ndcTmp.x >= treeCenterX
                  ? 1
                  : -1;
            for (let step = 0; step < 6; step++) {
              az -= deflectDir * 0.20;
              _originTmp.set(Math.cos(az) * dist, apexY, Math.sin(az) * dist);
              _ndcTmp.copy(_originTmp).project(camera);
              if (Math.abs(_ndcTmp.x - treeCenterX) >= exclusionHalfW) break;
            }
          }
        }

        // Guard 3: Left Mid-Waist Deep-Sky Typography Clearance
        // Keep left-flank fireworks & drooping willow/horsetail trails cleanly above the lowered
        // "Happy New Year + 2027 Countdown" zone (ndc_x in [-0.82, -0.27], ndc_y in [+0.05, +0.23])
        _ndcTmp.copy(_originTmp).project(camera);
        if (_ndcTmp.x > -0.94 && _ndcTmp.x < -0.18 && _ndcTmp.y < 0.50) {
          for (let lift = 0; lift < 7; lift++) {
            apexY += 1.75;
            _originTmp.y = apexY;
            _ndcTmp.copy(_originTmp).project(camera);
            if (_ndcTmp.y >= 0.50) break;
          }
        }

        // Keep visible blooms gracefully framed below the top viewport edge so canopies don't clip
        _ndcTmp.copy(_originTmp).project(camera);
        if (_ndcTmp.y > 0.78) {
          _originTmp.y -= (_ndcTmp.y - 0.74) * 9.5;
        }
      }

      if (attempt === 5 || isFarFromActiveBursts(_originTmp, opts.isManual ? 9.5 : 14.0)) {
        return;
      }
    }
  };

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
    let oldestSlot = -1;
    let oldestAge = 0.76;
    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i];
      if (slotAgesRef.current[candidate] > oldestAge) {
        oldestAge = slotAgesRef.current[candidate];
        oldestSlot = candidate;
      }
    }
    return oldestSlot >= 0 ? oldestSlot : null;
  };

  const pickShootingStarAzimuth = (): number => {
    const camBackAz = Math.atan2(camera.position.z, camera.position.x) + Math.PI;
    return Math.random() < 0.72
      ? camBackAz + (Math.random() - 0.5) * 3.6
      : Math.random() * Math.PI * 2;
  };

  /**
   * Aligns a firework slot's 3D tangent basis (uRights[slot], uUps[slot]) to face the active camera
   * from its 3D sky origin. Called at launch and locked one final time at the exact detonation instant
   * (curAge crossing LAUNCH_SPLIT), then strictly frozen throughout the bloom so '2027' and motif shells
   * remain anchored in real 3D night-sky space with authentic perspective parallax as the space rotates.
   */
  const orientSlotBasisToCamera = (slot: number): void => {
    const origin = sharedUniforms.origins[slot];
    _fwdTmp.copy(camera.position).sub(origin).normalize();
    _rightTmp.crossVectors(_worldUp, _fwdTmp);
    if (_rightTmp.lengthSq() < 0.001) {
      _rightTmp.set(1, 0, 0);
    } else {
      _rightTmp.normalize();
    }
    _upTmp.crossVectors(_fwdTmp, _rightTmp).normalize();

    const roll = slotRollsRef.current[slot];
    if (Math.abs(roll) > 1e-5) {
      const c = Math.cos(roll);
      const s = Math.sin(roll);
      const rx = _rightTmp.x * c + _upTmp.x * s;
      const ry = _rightTmp.y * c + _upTmp.y * s;
      const rz = _rightTmp.z * c + _upTmp.z * s;
      const ux = -_rightTmp.x * s + _upTmp.x * c;
      const uy = -_rightTmp.y * s + _upTmp.y * c;
      const uz = -_rightTmp.z * s + _upTmp.z * c;
      _rightTmp.set(rx, ry, rz).normalize();
      _upTmp.set(ux, uy, uz).normalize();
    }

    sharedUniforms.rights[slot].copy(_rightTmp);
    sharedUniforms.ups[slot].copy(_upTmp);
  };

  const triggerShootingStar = () => {
    const meteors = meteorsRef.current;
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      if (!m.active && m.mesh && m.mat) {
        m.active = true;
        m.age = 0;
        m.duration = 0.85 + Math.random() * 0.4;
        const az = pickShootingStarAzimuth();
        const dist = 42 + Math.random() * 14;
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
    // Anti-clutter concurrency restraint for automatic launches
    if (!opts.isManual) {
      const maxAllowed = opts.maxConcurrent ?? 2;
      if (countActiveShells() >= maxAllowed) {
        return false;
      }
    }

    const band: FireworkBand = opts.band ?? 'ambient';
    const strength = THREE.MathUtils.clamp(opts.strength ?? 0.58, 0, 1);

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
      for (let offset = 0; offset < AMBIENT_SHOW_SEQUENCE.length; offset++) {
        const seqIdx = (ambientSeqCursorRef.current + offset) % AMBIENT_SHOW_SEQUENCE.length;
        const cand = AMBIENT_SHOW_SEQUENCE[seqIdx];
        if (slotAgesRef.current[cand] <= 0.001) {
          slot = cand;
          ambientSeqCursorRef.current = (seqIdx + 1) % AMBIENT_SHOW_SEQUENCE.length;
          break;
        }
      }
    }

    if (slot === null) return false;

    const shellStyle = SLOT_STYLES[slot];
    const is2027 = shellStyle === STYLE_NEW_YEAR_2027;
    const isMotherChild = shellStyle === STYLE_MOTHER_CHILD;
    const isHorsetail = shellStyle === STYLE_HORSETAIL;
    const isWillow = shellStyle === STYLE_BROCADE_WILLOW;

    computeBalanced3DSkyOrigin(opts, is2027, isHorsetail);
    sharedUniforms.origins[slot].copy(_originTmp);

    const scale = is2027
      ? 4.65
      : isMotherChild
        ? 4.85 + strength * 0.85
        : 4.15 + strength * 0.95 + Math.random() * 0.35;

    const launchDur = opts.fastLaunch ? 0.35 + Math.random() * 0.08 : 0.48 + Math.random() * 0.12;
    const bloomDur = isMotherChild
      ? 3.30
      : is2027
        ? 3.25
        : isWillow || isHorsetail
          ? 3.00 + Math.random() * 0.35
          : 2.40 + Math.random() * 0.35;

    _launchStartTmp.set(
      _originTmp.x * (0.90 + (Math.random() - 0.5) * 0.05),
      -4.8 - Math.random() * 1.1,
      _originTmp.z * (0.94 + (Math.random() - 0.5) * 0.04)
    );
    sharedUniforms.launchStarts[slot].copy(_launchStartTmp);

    // Sample roll (0 for '2027' so digits read dead-level upright) and orient toward active camera
    slotRollsRef.current[slot] = is2027 ? 0 : (Math.random() - 0.5) * 0.22;
    orientSlotBasisToCamera(slot);

    const pairs = getThemeFireworkPairs(theme);
    let pairIdx = Math.floor(Math.random() * pairs.length);
    if (is2027) {
      pairIdx = 0; // Champagne-Gold & Warm Ivory '2027'
    } else if (shellStyle === STYLE_DOUBLE_HEART) {
      pairIdx = 2 % pairs.length; // Romantic Rose-Coral & Champagne Gold Heart
    } else if (isHorsetail || isWillow) {
      pairIdx = (Math.random() < 0.68 ? 0 : 4) % pairs.length; // Liquid Champagne / Amber Gold Waterfall
    }

    const pair = pairs[pairIdx];
    sharedUniforms.colorsA[slot].set(pair[0]);
    sharedUniforms.colorsB[slot].set(pair[1]);

    sharedUniforms.scales[slot] = scale;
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

    if (introReplayNonce !== lastReplayNonceRef.current) {
      lastReplayNonceRef.current = introReplayNonce;
      openingSaluteFiredRef.current = false;
    }

    // Celebratory Opening Twin-Salute when the spiral comet crowns the crystal star topper:
    // Left Mother-Child Multi-Break Shell + Right '2027' / 3D Double Heart!
    if (!openingSaluteFiredRef.current && growthProgress >= 0.93) {
      openingSaluteFiredRef.current = true;
      queuedVolleyRef.current.push(
        {
          delay: 0.02,
          options: { sideBias: -0.82, preferredSlot: 9, band: 'mid', strength: 0.86, isManual: true },
        },
        {
          delay: 0.36,
          options: { sideBias: 0.84, preferredSlot: 2, band: 'mid', strength: 0.84, isManual: true },
        }
      );
      autoTimerRef.current = 3.2;
      musicIdleTimerRef.current = 3.6;
    }

    // 1. Manual '烟花' Button / 'F' Key Curated Spatial Triads (always tree-clear & responsive):
    if (fireworkBurstNonce !== lastManualNonceRef.current) {
      lastManualNonceRef.current = fireworkBurstNonce;
      const mode = manualVolleyToggleRef.current % 2;
      manualVolleyToggleRef.current += 1;

      if (mode === 0) {
        // Volley A: '2027' Countdown Banner (Slot 9) + 3D Double Heart (Slot 2) + High Mother-Child Bouquet (Slot 1)
        queuedVolleyRef.current.push(
          {
            delay: 0.0,
            options: {
              sideBias: -0.80,
              preferredSlot: 9,
              band: 'mid',
              strength: 0.92,
              fastLaunch: true,
              isManual: true,
            },
          },
          {
            delay: 0.22,
            options: {
              sideBias: 0.82,
              preferredSlot: 2,
              band: 'mid',
              strength: 0.90,
              fastLaunch: true,
              isManual: true,
            },
          },
          {
            delay: 0.46,
            options: {
              sideBias: 0.0,
              allowHighZenith: true,
              preferredSlot: 1,
              band: 'bass',
              strength: 0.90,
              fastLaunch: true,
              isManual: true,
            },
          }
        );
      } else {
        // Volley B: Golden Horsetail Waterfall (Slot 4) + Rotating Spiral Pinwheel (Slot 3) + Dual-Ring Saturn (Slot 5)
        queuedVolleyRef.current.push(
          {
            delay: 0.0,
            options: {
              sideBias: -0.86,
              preferredSlot: 4,
              band: 'bass',
              strength: 0.88,
              fastLaunch: true,
              isManual: true,
            },
          },
          {
            delay: 0.20,
            options: {
              sideBias: 0.86,
              preferredSlot: 3,
              band: 'high',
              strength: 0.88,
              fastLaunch: true,
              isManual: true,
            },
          },
          {
            delay: 0.42,
            options: {
              sideBias: 0.56,
              allowHighZenith: true,
              preferredSlot: 5,
              band: 'mid',
              strength: 0.86,
              fastLaunch: true,
              isManual: true,
            },
          }
        );
      }
    }

    for (let i = queuedVolleyRef.current.length - 1; i >= 0; i--) {
      queuedVolleyRef.current[i].delay -= dt;
      if (queuedVolleyRef.current[i].delay <= 0) {
        const item = queuedVolleyRef.current[i];
        launchBurst(item.options);
        queuedVolleyRef.current.splice(i, 1);
      }
    }

    // 2. Uncluttered 360-Degree Sky Choreography (Restrained Concurrency & Breathing Room)
    if (growthProgress >= 0.90) {
      finale2027CooldownRef.current = Math.max(0, finale2027CooldownRef.current - dt);

      if (audioPlaying) {
        bassCooldownRef.current = Math.max(0, bassCooldownRef.current - dt);
        midCooldownRef.current = Math.max(0, midCooldownRef.current - dt);
        highCooldownRef.current = Math.max(0, highCooldownRef.current - dt);
        globalCooldownRef.current = Math.max(0, globalCooldownRef.current - dt);
        climaxCooldownRef.current = Math.max(0, climaxCooldownRef.current - dt);
        meteorHighCooldownRef.current = Math.max(0, meteorHighCooldownRef.current - dt);
        musicIdleTimerRef.current -= dt;

        const chorus = THREE.MathUtils.clamp(audioChorus, 0, 1);
        const maxMusicActive = chorus > 0.58 ? 3 : 2;
        const minGlobalGap = THREE.MathUtils.lerp(0.96, 0.52, chorus);
        const bassGap = THREE.MathUtils.lerp(2.05, 1.15, chorus);
        const midGap = THREE.MathUtils.lerp(2.15, 1.22, chorus);
        const highGap = THREE.MathUtils.lerp(1.95, 1.08, chorus);

        // Chorus Climax Twin-Bloom: periodically crowns open flanks with '2027' + 3D Double Heart
        if (
          chorus > 0.58 &&
          audioBassOnset > 0.52 &&
          audioMidOnset > 0.36 &&
          climaxCooldownRef.current <= 0 &&
          globalCooldownRef.current <= 0 &&
          countActiveShells() <= 1
        ) {
          const use2027EasterEgg =
            finale2027CooldownRef.current <= 0 && slotAgesRef.current[9] <= 0.001;
          const leftSlot = use2027EasterEgg ? 9 : undefined;
          const rightSlot = use2027EasterEgg ? 2 : undefined;

          const launched = launchBurst({
            band: 'bass',
            preferredSlot: leftSlot,
            sideBias: -0.80,
            strength: audioBassOnset,
            fastLaunch: true,
            maxConcurrent: 3,
          });
          if (launched) {
            if (use2027EasterEgg) {
              finale2027CooldownRef.current = 18.0;
            }
            queuedVolleyRef.current.push({
              delay: 0.22,
              options: {
                band: 'mid',
                preferredSlot: rightSlot,
                sideBias: 0.82,
                strength: audioMidOnset,
                fastLaunch: true,
                maxConcurrent: 3,
              },
            });
            bassCooldownRef.current = bassGap * 1.2;
            midCooldownRef.current = midGap * 1.2;
            globalCooldownRef.current = minGlobalGap * 1.45;
            climaxCooldownRef.current = 5.4;
            musicIdleTimerRef.current = 3.8;
          }
        } else if (globalCooldownRef.current <= 0) {
          let fired = false;

          if (audioBassOnset > 0.25 && bassCooldownRef.current <= 0) {
            if (
              launchBurst({
                band: 'bass',
                strength: audioBassOnset,
                fastLaunch: true,
                maxConcurrent: maxMusicActive,
              })
            ) {
              bassCooldownRef.current = bassGap;
              globalCooldownRef.current = minGlobalGap;
              musicIdleTimerRef.current = 3.8;
              fired = true;
            }
          }

          if (!fired && audioMidOnset > 0.25 && midCooldownRef.current <= 0) {
            if (
              launchBurst({
                band: 'mid',
                strength: audioMidOnset,
                fastLaunch: true,
                maxConcurrent: maxMusicActive,
              })
            ) {
              midCooldownRef.current = midGap;
              globalCooldownRef.current = minGlobalGap;
              musicIdleTimerRef.current = 3.8;
              fired = true;
            }
          }

          if (!fired && audioHighOnset > 0.26 && highCooldownRef.current <= 0) {
            if (
              launchBurst({
                band: 'high',
                strength: audioHighOnset,
                fastLaunch: true,
                maxConcurrent: maxMusicActive,
              })
            ) {
              highCooldownRef.current = highGap;
              globalCooldownRef.current = minGlobalGap;
              musicIdleTimerRef.current = 3.8;
              fired = true;
            }
          }
        }

        if (audioHighOnset > 0.36 && meteorHighCooldownRef.current <= 0) {
          if (triggerShootingStar()) {
            meteorHighCooldownRef.current = THREE.MathUtils.lerp(1.9, 0.9, chorus);
          }
        }

        if (musicIdleTimerRef.current <= 0) {
          launchBurst({ band: 'ambient', strength: 0.48, maxConcurrent: 2 });
          musicIdleTimerRef.current = 3.3 + Math.random() * 1.1;
        }
      } else {
        // Serene, airy 360-degree ambient rotation (never > 2 simultaneous shells)
        autoTimerRef.current -= dt;
        if (autoTimerRef.current <= 0) {
          launchBurst({ band: 'ambient', strength: 0.60, maxConcurrent: 2 });
          autoTimerRef.current = 2.65 + Math.random() * 1.25;
        }
      }
    }

    // 3. Advance Shell Timelines & Sync Uniforms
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
          const launchRate = LAUNCH_SPLIT / Math.max(0.22, slotLaunchDursRef.current[i]);
          const nextAge = curAge + dt * launchRate;
          if (nextAge >= LAUNCH_SPLIT) {
            // Lock 3D basis facing the current live camera at the exact instant of shell detonation;
            // afterwards it stays anchored in real 3D sky space as the scene rotates!
            orientSlotBasisToCamera(i);
          }
          slotAgesRef.current[i] = nextAge;
        } else {
          const bloomRate = (1.0 - LAUNCH_SPLIT) / Math.max(1.5, slotBloomDursRef.current[i]);
          slotAgesRef.current[i] = curAge + dt * bloomRate;
          if (slotAgesRef.current[i] >= 1.0) {
            slotAgesRef.current[i] = 0;
          }
        }
      }
      sharedUniforms.ages[i] = slotAgesRef.current[i];
    }

    // 4. Update Needle-Fine 360-Degree Night-Sky Shooting Stars
    const meteors = meteorsRef.current;
    for (let i = 0; i < meteors.length; i++) {
      const m = meteors[i];
      if (!m.mesh || !m.mat) continue;

      if (!m.active) {
        const passiveRate =
          growthProgress < 0.85 ? 0.25 : audioPlaying ? 0.38 + audioEnergy * 0.25 : 0.80;
        m.cooldown -= dt * passiveRate;
        m.mesh.visible = false;
        if (m.cooldown <= 0) {
          m.active = true;
          m.age = 0;
          m.duration = 0.95 + Math.random() * 0.45;
          const az = pickShootingStarAzimuth();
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
        m.cooldown = 3.8 + Math.random() * 5.0;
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
      {/* Pass 0: Ascending Mortar Rockets climbing from distant horizon */}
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

      {/* Pass 3: Volumetric Tapered Pyrotechnic Plumes, Multi-Break Bouquets & '2027' Motif */}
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

      {/* Pass 4: Needle-Fine 360-Degree Night-Sky Shooting Stars */}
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
