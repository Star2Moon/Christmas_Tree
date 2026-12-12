import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, ThemeId, TreeThemeConfig } from '../types';
import {
  generatePolaroidLayout,
  getTreeRadiusAt,
  TREE_BASE_RADIUS,
  TREE_BASE_Y,
  TREE_HEIGHT,
} from '../utils/geometry';

// Exact conical slope half-angle (~20.25 deg) so each ribbon knot & streamer drapes flush along the tree cone
const TREE_SLOPE_TILT = -Math.atan2(TREE_BASE_RADIUS, TREE_HEIGHT);

interface OrganzaPalette {
  chiffon: string;
  shade: string;
  sheen: string;
  goldWire: string;
}

const ORGANZA_PALETTES: Record<ThemeId, OrganzaPalette> = {
  // Default obsidian-rose & champagne theme: sheer champagne-blush organza + fine 24K gold-wire edge
  romance: {
    chiffon: '#F3DFC2',
    shade: '#9A7448',
    sheen: '#FFF5E4',
    goldWire: '#FFF6DF',
  },
  // Pure champagne-gold galaxy theme
  volt: {
    chiffon: '#F5DFB0',
    shade: '#8F6832',
    sheen: '#FFF8E6',
    goldWire: '#FFFBEB',
  },
  // Arctic midnight silver & frost-diamond theme
  frozen: {
    chiffon: '#D6EAF8',
    shade: '#4B6E91',
    sheen: '#F4FAFF',
    goldWire: '#FFFFFF',
  },
};

// ============================================================================
// Haute-Couture Semi-Translucent Champagne Organza & Fine Gold-Wire Shader
// - Uses NormalBlending + transparent=true + depthWrite=false:
//   * Gossamer interior stays airy & semi-translucent (alpha ~0.18..0.30) so
//     the 60,000 sparkling tree particles shine naturally through the silk veil
//     with zero opaque plastic look and zero additive white-out blur.
//   * Razor-thin 24K gold-wire selvedge border (alpha ~0.88) draws a crisp,
//     calligraphic luxury ribbon contour matching AuroraRibbon's visual DNA.
// ============================================================================
const coutureOrganzaVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uAudioBass;

  attribute vec3 aTangent;
  attribute vec3 aFabric; // (x = creaseShade 0..1, y = flutterWeight 0..1, z = partId: 0=knot, 1=loop, 2=tail)

  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vTangentWorld;
  varying vec3 vWorldPos;
  varying float vCreaseShade;
  varying float vPartId;

  void main() {
    vUv = uv;
    vCreaseShade = aFabric.x;
    float flutterW = aFabric.y;
    vPartId = aFabric.z;

    vec3 pos = position;

    // Unique spatial breeze phase per bow from its world placement
    float bowPhase = modelMatrix[3].x * 1.4 + modelMatrix[3].z * 1.8 + modelMatrix[3].y * 0.6;

    // Languid French silk breeze undulation along the slender loops & long streamers
    float waveLong = sin(uv.x * 6.8 - uTime * 1.45 + bowPhase);
    float waveSoft = cos(uv.x * 11.5 - uTime * 1.05 + bowPhase * 1.3) * 0.45;
    float bassBreath = uAudioBass * 0.014 * flutterW;

    pos += normal * ((waveLong * 0.030 + waveSoft * 0.014) * flutterW + bassBreath);
    pos.x += (waveLong * 0.022 + waveSoft * 0.010) * flutterW;

    vec4 worldPos4 = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos4.xyz;

    mat3 worldRot = mat3(modelMatrix);
    vNormalWorld = normalize(worldRot * normal);
    vTangentWorld = normalize(worldRot * aTangent);

    gl_Position = projectionMatrix * viewMatrix * worldPos4;
  }
`;

const coutureOrganzaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform float uReveal;
  uniform float uAudioEnergy;
  uniform float uAudioHigh;
  uniform vec3 uChiffonCol;
  uniform vec3 uShadeCol;
  uniform vec3 uSheenCol;
  uniform vec3 uGoldWireCol;

  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vTangentWorld;
  varying vec3 vWorldPos;
  varying float vCreaseShade;
  varying float vPartId;

  void main() {
    if (uReveal <= 0.005) discard;

    vec3 N = normalize(vNormalWorld);
    if (!gl_FrontFacing) {
      N = -N;
    }
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Orthonormal silk fiber basis for delicate anisotropic organza sheen
    vec3 T = normalize(vTangentWorld - N * dot(vTangentWorld, N));
    vec3 B = normalize(cross(N, T));

    vec3 L_key = normalize(vec3(12.0, 18.0, 14.0));
    vec3 L_rim = normalize(vec3(-15.0, 11.0, -12.0));

    float NdotV = max(0.0, dot(N, V));
    float fresnel = pow(1.0 - NdotV, 2.05);

    // Anisotropic silk weft highlight gliding smoothly across curved bow arcs
    vec3 H = normalize(L_key + V);
    float TdotH = dot(T, H);
    float BdotH = dot(B, H);
    float NdotH = max(0.001, dot(N, H));
    float aniso = exp(max(-18.0, -2.0 * ((TdotH * TdotH) / 0.22 + (BdotH * BdotH) / 0.022) / (1.0 + NdotH)));
    aniso *= smoothstep(-0.15, 0.35, dot(N, L_key));

    float rimLight = clamp(dot(N, L_rim) * 0.5 + 0.5, 0.0, 1.0) * 0.28;

    // Fine haute-couture woven diamond organza micro-shimmer (matches AuroraRibbon)
    float weaveA = sin(vUv.x * 175.0 + vUv.y * 26.0 - uTime * 0.75);
    float weaveB = sin(vUv.x * 175.0 - vUv.y * 26.0 - uTime * 0.75);
    float organzaShimmer = smoothstep(0.58, 0.98, weaveA * weaveB) * 0.18;

    // Gentle travelling silk light wave along the ribbon
    float silkFlow = pow(0.5 + 0.5 * sin(vUv.x * 10.0 - uTime * (1.25 + uAudioEnergy * 0.85)), 3.0) * 0.16;

    // Translucent chiffon body color with subtle pinched-waist depth
    float shadeMix = clamp(vCreaseShade * (0.68 + 0.32 * clamp(dot(N, L_key) * 0.5 + 0.5, 0.0, 1.0)) + rimLight * 0.25, 0.0, 1.0);
    vec3 silkCol = mix(uShadeCol, uChiffonCol, smoothstep(0.10, 0.92, shadeMix));
    float sheenStrength = clamp(aniso * 0.52 + fresnel * 0.28 + organzaShimmer + silkFlow, 0.0, 0.82);
    silkCol = mix(silkCol, uSheenCol, sheenStrength);

    // Razor-thin 24K metallic gold-wire selvedge border (细金丝边)
    float edgeDist = abs(vUv.y - 0.5) * 2.0; // 0 at ribbon center, 1 at outer selvedge
    float sideWire = smoothstep(0.835, 0.945, edgeDist);
    float innerFiligree = exp(-pow((edgeDist - 0.74) * 26.0, 2.0)) * 0.22;
    // Delicate gold-wire finish along the oblique bias-cut streamer tip
    float tipWire = step(1.5, vPartId) * smoothstep(0.968, 0.996, vUv.x);
    float wireMask = clamp(max(sideWire, tipWire), 0.0, 1.0);

    // Subtle diamond glint dancing along the hairline gold wire
    float wireTwinkle = pow(max(0.0, sin(vUv.x * 130.0 - uTime * 2.3) * cos(vUv.y * 60.0 + uTime * 1.6)), 6.0);
    float glintBoost = wireTwinkle * (0.45 + uAudioHigh * 0.55 + uAudioEnergy * 0.30);

    vec3 wireCol = mix(uChiffonCol, uGoldWireCol, 0.82) * (0.98 + glintBoost * 0.22);
    // Keep chiffon body <= 0.95 (zero bloom blur) and hairline wire peak <= 1.14 (whisper-fine jewel halo)
    silkCol = min(silkCol + uGoldWireCol * innerFiligree * 0.22, vec3(0.95));
    wireCol = min(wireCol, vec3(1.14));

    vec3 finalCol = mix(silkCol, wireCol, wireMask);

    // Gossamer semi-translucency: ~0.19..0.32 across the sheer silk blade, ~0.88 on the fine gold-wire edge
    float knotSolidity = (1.0 - step(0.5, vPartId)) * 0.16; // Slightly richer density at the tiny center knot
    float chiffonAlpha = 0.175 + knotSolidity + fresnel * 0.14 + aniso * 0.12 + organzaShimmer * 0.25 + innerFiligree * 0.18;
    float finalAlpha = mix(chiffonAlpha, 0.88, wireMask);

    // Softly lighten in unleashed nebula mode so Polaroid gallery remains primary
    float nebulaFade = mix(0.62, 1.0, smoothstep(0.08, 0.85, uProgress));
    finalAlpha *= nebulaFade * uReveal;

    if (finalAlpha < 0.008) discard;
    gl_FragColor = vec4(finalCol, clamp(finalAlpha, 0.0, 0.92));
  }
`;

// Sparse, whisper-fine stardust motes drifting gently along the two couture bows
const whisperDustVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uGrowth;
  uniform float uProgress;
  uniform float uPixelRatio;
  uniform float uAudioEnergy;
  uniform vec3 uGold;
  uniform vec3 uSparkle;

  attribute float aTier;
  attribute float aPhase;
  attribute float aScale;
  attribute vec3 aChaosPos;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float growthReveal = smoothstep(aTier - 0.025, aTier + 0.075, uGrowth * 1.06);
    if (growthReveal <= 0.005) {
      vAlpha = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float eased = 1.0 - pow(1.0 - clamp(uProgress, 0.0, 1.0), 3.0);
    vec3 pos = mix(aChaosPos, position, eased);

    pos.y += sin(uTime * 1.35 + aPhase * 6.2831) * 0.036;
    pos.x += cos(uTime * 1.05 + aPhase * 6.2831) * 0.026;

    float twinkle = pow(max(0.0, sin(uTime * (2.0 + fract(aPhase * 4.3) * 1.8) + aPhase * 17.0)), 5.0);
    vColor = mix(uGold, uSparkle, 0.45 + twinkle * 0.55) * (1.0 + twinkle * 0.28 + uAudioEnergy * 0.16);
    vAlpha = (0.20 + twinkle * 0.44) * growthReveal * mix(0.32, 0.82, eased);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aScale * (1.0 + twinkle * 0.30) * uPixelRatio * (15.0 / max(4.0, -mvPos.z)), 1.0, 3.6);
  }
`;

const whisperDustFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.01) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = exp(-d * 15.0);
    float crossGlint = (exp(-abs(uv.x) * 34.0) * exp(-abs(uv.y) * 7.5)
                      + exp(-abs(uv.y) * 34.0) * exp(-abs(uv.x) * 7.5)) * 0.38;
    float alpha = clamp((core + crossGlint) * vAlpha, 0.0, 1.0);
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

// ============================================================================
// Slender Haute-Couture French Ribbon Bow Geometry Builder
// - Constant slender physical ribbon width (no fat cartoon wing ballooning)
// - Pure single-layer airy elongated 3D loops (no stuffed inner cuff clutter)
// - Delicate petite cinched silk waist knot
// - Asymmetric flowing S-curved streamers with crisp 40-deg oblique bias-cut tips
// ============================================================================
interface OrganzaAcc {
  positions: number[];
  uvs: number[];
  tangents: number[];
  fabrics: number[];
  indices: number[];
  localDust: THREE.Vector3[];
}

interface OrganzaSample {
  center: THREE.Vector3;
  tangent: THREE.Vector3;
  widthDir: THREE.Vector3;
  normalDir: THREE.Vector3;
  halfWidth: number;
  camber: number;
  creaseShade: number;
  flutterWeight: number;
  partId: number;
  biasSlant?: number; // Oblique diagonal bias cut at streamer tip
}

const appendOrganzaStrip = (
  acc: OrganzaAcc,
  samples: OrganzaSample[],
  crossSegs: number,
  dustStride = 0
): void => {
  if (samples.length < 2) return;
  const baseVert = acc.positions.length / 3;
  const cols = crossSegs + 1;
  const p = new THREE.Vector3();

  for (let i = 0; i < samples.length; i++) {
    const u = i / (samples.length - 1);
    const smp = samples[i];

    for (let j = 0; j <= crossSegs; j++) {
      const v = j / crossSegs;
      const s = (v - 0.5) * 2.0; // -1 .. +1 across slender ribbon width

      const dome = (1.0 - s * s) * smp.camber;

      p.copy(smp.center)
        .addScaledVector(smp.widthDir, s * smp.halfWidth)
        .addScaledVector(smp.normalDir, dome);

      // Haute-couture 40-deg oblique diagonal bias-cut streamer tip
      if (smp.biasSlant && Math.abs(smp.biasSlant) > 0.0001) {
        const slantOffset = (1.0 - s) * 0.5 * smp.biasSlant;
        p.addScaledVector(smp.tangent, -slantOffset);
      }

      acc.positions.push(p.x, p.y, p.z);
      acc.uvs.push(u, v);
      acc.tangents.push(smp.tangent.x, smp.tangent.y, smp.tangent.z);
      acc.fabrics.push(smp.creaseShade, smp.flutterWeight, smp.partId);

      if (dustStride > 0 && j === crossSegs && i % dustStride === 0) {
        acc.localDust.push(p.clone());
      }
    }
  }

  for (let i = 0; i < samples.length - 1; i++) {
    const r0 = baseVert + i * cols;
    const r1 = baseVert + (i + 1) * cols;
    for (let j = 0; j < crossSegs; j++) {
      acc.indices.push(r0 + j, r0 + j + 1, r1 + j);
      acc.indices.push(r0 + j + 1, r1 + j + 1, r1 + j);
    }
  }
};

interface SlenderCoutureBowSpec {
  halfSpan: number;         // Elongated horizontal reach of one slender bow loop
  ribbonHalfWidth: number;  // Narrow physical half-width of the French organza ribbon
  loopDepth: number;        // Graceful 3D forward loop volume
  wingLift: number;         // Subtle airy lift / poise of the slender ears
  leftTailLength: number;   // Asymmetric left streamer length
  rightTailLength: number;  // Asymmetric right streamer length
  tailSpread: number;       // Gentle lateral S-drape spread
  dominantSide?: -1 | 1;    // Mirrors subtle hand-tied ear poise (+1 = right longer, -1 = left longer)
}

const buildSlenderCoutureBowGeo = (
  spec: SlenderCoutureBowSpec
): { geometry: THREE.BufferGeometry; localDust: THREE.Vector3[] } => {
  const {
    halfSpan,
    ribbonHalfWidth,
    loopDepth,
    wingLift,
    leftTailLength,
    rightTailLength,
    tailSpread,
    dominantSide = 1,
  } = spec;

  const acc: OrganzaAcc = {
    positions: [],
    uvs: [],
    tangents: [],
    fabrics: [],
    indices: [],
    localDust: [],
  };

  const knotHalfW = ribbonHalfWidth * 0.62;
  const knotH = ribbonHalfWidth * 0.86;
  const knotZ = loopDepth * 0.78;

  // --------------------------------------------------------------------------
  // 1. Petite Cinched Silk Waist Knot (neat, refined, never bulky)
  // --------------------------------------------------------------------------
  {
    const segs = 22;
    const samples: OrganzaSample[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = (u - 0.5) * Math.PI * 1.55;
      const cy = Math.sin(a) * knotH;
      const cz = loopDepth * 0.22 + Math.cos(a) * (knotZ - loopDepth * 0.22);

      const normalDir = new THREE.Vector3(0, Math.sin(a), Math.cos(a)).normalize();
      const tangent = new THREE.Vector3(0, Math.cos(a), -Math.sin(a)).normalize();
      const widthDir = new THREE.Vector3(1, 0, 0);
      const front = 0.5 + 0.5 * Math.cos(a);

      samples.push({
        center: new THREE.Vector3(0, cy, cz),
        tangent,
        widthDir,
        normalDir,
        halfWidth: knotHalfW * (0.86 + 0.16 * front),
        camber: knotHalfW * 0.18 * front,
        creaseShade: 0.58 + 0.42 * front,
        flutterWeight: 0.02,
        partId: 0.0,
      });
    }
    appendOrganzaStrip(acc, samples, 8, 0);
  }

  // --------------------------------------------------------------------------
  // 2. Single-Layer Airy Elongated Slender Ribbon Loops (Left & Right)
  // Upper-front pass arches slightly higher while lower-back return sweeps
  // slightly lower so an elegant open airy ribbon loop contour is visible!
  // --------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    // Subtle natural hand-tied asymmetry (+3% on dominant side, gentle poise difference)
    const isDom = side === dominantSide;
    const span = halfSpan * (isDom ? 1.03 : 0.98);
    const lift = wingLift * (isDom ? 0.94 : 1.06);
    const loopArchY = ribbonHalfWidth * 0.78;

    const controlPts = [
      new THREE.Vector3(side * knotHalfW * 0.36, 0.012, loopDepth * 0.44),
      new THREE.Vector3(side * span * 0.28, loopArchY * 0.62 + lift * 0.28, loopDepth * 0.84),
      new THREE.Vector3(side * span * 0.65, loopArchY * 0.95 + lift * 0.68, loopDepth * 1.0),
      new THREE.Vector3(side * span * 0.93, loopArchY * 0.66 + lift * 0.94, loopDepth * 0.78),
      new THREE.Vector3(side * span * 1.0, loopArchY * 0.22 + lift * 0.90, loopDepth * 0.44),
      new THREE.Vector3(side * span * 0.88, -loopArchY * 0.22 + lift * 0.68, loopDepth * 0.16),
      new THREE.Vector3(side * span * 0.54, -loopArchY * 0.50 + lift * 0.36, loopDepth * 0.10),
      new THREE.Vector3(side * knotHalfW * 0.34, -0.01, loopDepth * 0.20),
    ];

    const curve = new THREE.CatmullRomCurve3(controlPts, false, 'centripetal', 0.5);
    const segs = 56;
    const pts = curve.getSpacedPoints(segs);
    const samples: OrganzaSample[] = [];

    const rawUp = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const widthDir = new THREE.Vector3();
    const normalDir = new THREE.Vector3();

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      curve.getTangent(u, tangent).normalize();

      const gentleTilt = Math.sin(Math.min(1.0, u * 1.2) * Math.PI) * 0.14;
      rawUp.set(side * gentleTilt, 1.0, 0.0).normalize();

      widthDir.copy(rawUp).addScaledVector(tangent, -rawUp.dot(tangent)).normalize();
      normalDir.crossVectors(tangent, widthDir).multiplyScalar(side).normalize();

      // Constant slender French ribbon width along the ear; smoothly pinched ONLY entering the knot
      const knotPinch =
        THREE.MathUtils.smoothstep(u, 0.0, 0.15) * THREE.MathUtils.smoothstep(1.0 - u, 0.0, 0.14);
      const slenderWidth = ribbonHalfWidth * (0.38 + 0.64 * knotPinch);

      const backDim = 1.0 - 0.24 * THREE.MathUtils.smoothstep(u, 0.50, 0.68);
      const creaseShade = (0.48 + 0.52 * knotPinch) * backDim;

      samples.push({
        center: pts[i],
        tangent: tangent.clone(),
        widthDir: widthDir.clone(),
        normalDir: normalDir.clone(),
        halfWidth: slenderWidth,
        camber: slenderWidth * 0.13,
        creaseShade,
        flutterWeight: 0.08 + 0.32 * Math.sin(u * Math.PI),
        partId: 1.0,
      });
    }

    appendOrganzaStrip(acc, samples, 10, 14);
  }

  // --------------------------------------------------------------------------
  // 3. Asymmetric Flowing S-Curved Haute-Couture Streamers (Left & Right)
  // Slender, languid silk drapes with crisp 40-deg oblique bias-cut tips
  // --------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    const tLen = side === -1 ? leftTailLength : rightTailLength;
    const isLongerTail = side === -1 ? leftTailLength >= rightTailLength : rightTailLength > leftTailLength;
    const spread = tailSpread * (isLongerTail ? 1.06 : 0.86);
    const startX = knotHalfW * 0.28;

    // Gentle S-curve calligraphy line draping gracefully down along the conical tree slope
    const tailPts = [
      new THREE.Vector3(side * startX, -ribbonHalfWidth * 0.08, loopDepth * 0.26),
      new THREE.Vector3(side * (startX + spread * 0.24), -tLen * 0.22, loopDepth * 0.38),
      new THREE.Vector3(side * (startX + spread * 0.44), -tLen * 0.50, loopDepth * 0.26),
      new THREE.Vector3(side * (startX + spread * 0.78), -tLen * 0.77, loopDepth * 0.30),
      new THREE.Vector3(side * (startX + spread * 1.02), -tLen * 1.0, loopDepth * 0.20),
    ];

    const curve = new THREE.CatmullRomCurve3(tailPts, false, 'centripetal', 0.5);
    const segs = 40;
    const pts = curve.getSpacedPoints(segs);
    const samples: OrganzaSample[] = [];

    const tangent = new THREE.Vector3();
    const forwardHint = new THREE.Vector3();
    const widthDir = new THREE.Vector3();
    const normalDir = new THREE.Vector3();

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      curve.getTangent(u, tangent).normalize();

      // Delicate silk ribbon twist along the long flowing streamer so light glides down the gold wire
      const silkTwist = side * (0.14 + Math.sin(u * Math.PI * 1.35) * 0.18);
      forwardHint.set(Math.sin(silkTwist), 0.06, Math.cos(silkTwist)).normalize();

      widthDir.crossVectors(tangent, forwardHint).normalize();
      if (widthDir.x < 0) widthDir.negate();
      normalDir.crossVectors(widthDir, tangent).normalize();
      if (normalDir.z < 0) normalDir.negate();

      // Constant slender ribbon width, cinched softly only at the very top under the knot
      const topPinch = THREE.MathUtils.smoothstep(u, 0.0, 0.16);
      const halfW = ribbonHalfWidth * 0.94 * (0.40 + 0.60 * topPinch);

      // Clean 40-deg oblique bias cut near the streamer end (tapering cleanly toward the outer point)
      const biasRamp = THREE.MathUtils.smoothstep(u, 0.86, 1.0);
      const biasSlant = biasRamp * halfW * 1.65 * side;

      samples.push({
        center: pts[i],
        tangent: tangent.clone(),
        widthDir: widthDir.clone(),
        normalDir: normalDir.clone(),
        halfWidth: halfW,
        camber: halfW * 0.12 * (1.0 - u * 0.3),
        creaseShade: 0.52 + 0.48 * THREE.MathUtils.smoothstep(u, 0.0, 0.22),
        flutterWeight: Math.pow(u, 0.78) * 1.15,
        partId: 2.0,
        biasSlant,
      });
    }

    appendOrganzaStrip(acc, samples, 8, 10);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  geometry.setAttribute('aTangent', new THREE.Float32BufferAttribute(acc.tangents, 3));
  geometry.setAttribute('aFabric', new THREE.Float32BufferAttribute(acc.fabrics, 3));
  geometry.setIndex(acc.indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  return { geometry, localDust: acc.localDust };
};

// ============================================================================
// 360-Degree 4-Bow Diagonal Placement (Front Pair + Height-Adapted Back Pair)
// ============================================================================
interface FocalBowItem {
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  yNorm: number;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  chaosPos: THREE.Vector3;
  chaosQuat: THREE.Quaternion;
  phase: number;
}

const angularDistance = (a: number, b: number): number => {
  const diff = ((a - b) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
  return Math.abs(diff);
};

const easeOutCubic = (x: number): number => 1 - Math.pow(1 - x, 3);

interface CoutureTreeBowsProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _driftQuat = new THREE.Quaternion();
const _cChiffon = new THREE.Color();
const _cShade = new THREE.Color();
const _cSheen = new THREE.Color();
const _cWire = new THREE.Color();

export const CoutureTreeBows: React.FC<CoutureTreeBowsProps> = ({ busRef, theme }) => {
  const meshRefs = useRef<Array<THREE.Mesh | null>>([]);
  const dustMatRef = useRef<THREE.ShaderMaterial>(null);

  const initialPal = ORGANZA_PALETTES[theme.id] || ORGANZA_PALETTES.romance;

  const { focalBows, dustGeo } = useMemo(() => {
    const makeBowMaterial = () =>
      new THREE.ShaderMaterial({
        vertexShader: coutureOrganzaVertexShader,
        fragmentShader: coutureOrganzaFragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uProgress: { value: 1 },
          uReveal: { value: 0 },
          uAudioBass: { value: 0 },
          uAudioEnergy: { value: 0 },
          uAudioHigh: { value: 0 },
          uChiffonCol: { value: new THREE.Color(initialPal.chiffon) },
          uShadeCol: { value: new THREE.Color(initialPal.shade) },
          uSheenCol: { value: new THREE.Color(initialPal.sheen) },
          uGoldWireCol: { value: new THREE.Color(initialPal.goldWire) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
      });

    // 1. Front Upper Conical-Slope Slender Couture Bow (86.2% height — preserved unchanged)
    const frontUpperBuilt = buildSlenderCoutureBowGeo({
      halfSpan: 0.48,
      ribbonHalfWidth: 0.064,
      loopDepth: 0.17,
      wingLift: 0.075,
      leftTailLength: 1.14,
      rightTailLength: 1.46,
      tailSpread: 0.34,
      dominantSide: 1,
    });

    // 2. Front Lower Asymmetric Outer-Slope Slender Couture Bow (14.2% height — preserved unchanged)
    const frontLowerBuilt = buildSlenderCoutureBowGeo({
      halfSpan: 0.68,
      ribbonHalfWidth: 0.088,
      loopDepth: 0.24,
      wingLift: 0.095,
      leftTailLength: 1.42,
      rightTailLength: 1.78,
      tailSpread: 0.48,
      dominantSide: 1,
    });

    // 3. Back Upper Conical-Slope Slender Couture Bow (83.2% height — slightly fuller cone section, mirrored tails)
    const backUpperBuilt = buildSlenderCoutureBowGeo({
      halfSpan: 0.52,          // Micro-adapted (~1.04 span) for the 83.2% cone diameter
      ribbonHalfWidth: 0.068,
      loopDepth: 0.185,
      wingLift: 0.080,
      leftTailLength: 1.38,    // Mirrored left-longer / right-shorter flowing silk rhythm
      rightTailLength: 1.10,
      tailSpread: 0.36,
      dominantSide: -1,
    });

    // 4. Back Lower Asymmetric Outer-Slope Slender Couture Bow (13.0% height — Polaroid-safe pocket, mirrored tails)
    const backLowerBuilt = buildSlenderCoutureBowGeo({
      halfSpan: 0.71,          // Micro-adapted (~1.42 span) for the 13.0% lower branch mantle
      ribbonHalfWidth: 0.091,
      loopDepth: 0.25,
      wingLift: 0.098,
      leftTailLength: 1.74,    // Long S-curved left streamer hovering cleanly above star-sea floor
      rightTailLength: 1.40,
      tailSpread: 0.50,
      dominantSide: -1,
    });

    const lowerPolaroidAngles = generatePolaroidLayout(12)
      .filter((p) => (p.targetPos.y - TREE_BASE_Y) / TREE_HEIGHT < 0.22)
      .map((p) => Math.atan2(p.targetPos.z, p.targetPos.x));

    const resolveSafeLowerAngle = (candidateTheta: number): number => {
      let theta = candidateTheta;
      for (const pAngle of lowerPolaroidAngles) {
        if (angularDistance(theta, pAngle) < 0.38) {
          const dir = Math.sin(theta - pAngle) >= 0 ? 1 : -1;
          theta = pAngle + dir * 0.42;
        }
      }
      return theta;
    };

    const euler = new THREE.Euler();
    const items: FocalBowItem[] = [];
    const localSources: THREE.Vector3[][] = [];

    const addPlacement = (
      built: { geometry: THREE.BufferGeometry; localDust: THREE.Vector3[] },
      yNorm: number,
      theta: number,
      radialPad: number,
      roll: number,
      chaosR: number,
      chaosY: number,
      chaosThetaShift: number,
      phase: number
    ) => {
      const mountR = getTreeRadiusAt(yNorm, theta) + radialPad;
      const mountY = TREE_BASE_Y + yNorm * TREE_HEIGHT;
      const tx = Math.cos(theta) * mountR;
      const tz = Math.sin(theta) * mountR;
      const yaw = Math.atan2(tx, tz);

      euler.set(TREE_SLOPE_TILT, yaw, roll, 'YXZ');
      const targetQuat = new THREE.Quaternion().setFromEuler(euler);

      const cTheta = theta + chaosThetaShift;
      const chaosPos = new THREE.Vector3(Math.cos(cTheta) * chaosR, chaosY, Math.sin(cTheta) * chaosR);
      euler.set(-0.18, yaw + chaosThetaShift * 0.7, roll * 1.8, 'YXZ');
      const chaosQuat = new THREE.Quaternion().setFromEuler(euler);

      items.push({
        geometry: built.geometry,
        material: makeBowMaterial(),
        yNorm,
        targetPos: new THREE.Vector3(tx, mountY, tz),
        targetQuat,
        chaosPos,
        chaosQuat,
        phase,
      });
      localSources.push(built.localDust);
    };

    // BOW #1: Front Upper-Left Conical Slope (86.2% height — existing)
    addPlacement(frontUpperBuilt, 0.862, 1.72, 0.15, -0.045, 10.4, 4.1, 0.55, 0.6);

    // BOW #2: Front Lower-Right Conical Slope (14.2% height — existing)
    addPlacement(frontLowerBuilt, 0.142, resolveSafeLowerAngle(1.34), 0.20, 0.05, 11.4, -2.2, -0.50, 2.4);

    // BOW #3: Back Upper Conical Slope (83.2% height — upper-left when viewed from back)
    addPlacement(backUpperBuilt, 0.832, 5.00, 0.155, 0.045, 10.8, 3.5, -0.52, 3.9);

    // BOW #4: Back Lower Conical Slope (13.0% height — lower-right when viewed from back, >42° clear of Polaroids)
    addPlacement(backLowerBuilt, 0.130, resolveSafeLowerAngle(4.06), 0.205, -0.05, 11.8, -2.6, 0.48, 5.3);

    // ------------------------------------------------------------------------
    // Whisper-Fine Pinpoint Stardust Along All 4 Couture Bows (~72 motes total)
    // ------------------------------------------------------------------------
    const dustItems: Array<{ pos: THREE.Vector3; chaos: THREE.Vector3; tier: number }> = [];
    const tmpV = new THREE.Vector3();
    const tmpC = new THREE.Vector3();

    for (let b = 0; b < items.length; b++) {
      const bow = items[b];
      const pts = localSources[b];
      for (let s = 0; s < pts.length; s++) {
        tmpV.copy(pts[s]).applyQuaternion(bow.targetQuat).add(bow.targetPos);
        tmpC.copy(pts[s]).applyQuaternion(bow.chaosQuat).add(bow.chaosPos);
        dustItems.push({
          pos: tmpV.clone(),
          chaos: tmpC.clone(),
          tier: bow.yNorm,
        });
      }
    }

    const dCount = dustItems.length;
    const dPos = new Float32Array(dCount * 3);
    const dChaos = new Float32Array(dCount * 3);
    const dTier = new Float32Array(dCount);
    const dPhase = new Float32Array(dCount);
    const dScale = new Float32Array(dCount);

    for (let i = 0; i < dCount; i++) {
      const d = dustItems[i];
      dPos[i * 3] = d.pos.x;
      dPos[i * 3 + 1] = d.pos.y;
      dPos[i * 3 + 2] = d.pos.z;

      dChaos[i * 3] = d.chaos.x;
      dChaos[i * 3 + 1] = d.chaos.y;
      dChaos[i * 3 + 2] = d.chaos.z;

      dTier[i] = d.tier;
      dPhase[i] = (i * 0.618034) % 1.0;
      dScale[i] = 1.1 + (i % 4) * 0.38;
    }

    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dGeo.setAttribute('aChaosPos', new THREE.BufferAttribute(dChaos, 3));
    dGeo.setAttribute('aTier', new THREE.BufferAttribute(dTier, 1));
    dGeo.setAttribute('aPhase', new THREE.BufferAttribute(dPhase, 1));
    dGeo.setAttribute('aScale', new THREE.BufferAttribute(dScale, 1));
    dGeo.computeBoundingSphere();

    return { focalBows: items, dustGeo: dGeo };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dustUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uGrowth: { value: 0 },
      uProgress: { value: 1 },
      uPixelRatio: {
        value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1,
      },
      uAudioEnergy: { value: 0 },
      uGold: { value: new THREE.Color(initialPal.chiffon) },
      uSparkle: { value: new THREE.Color(initialPal.goldWire) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      for (const bow of focalBows) {
        bow.geometry.dispose();
        bow.material.dispose();
      }
      dustGeo.dispose();
    };
  }, [focalBows, dustGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { growthProgress, progress, audioBass, audioEnergy, audioHigh } = busRef.current;
    const blend = 1 - Math.exp(-5 * delta);

    const pal = ORGANZA_PALETTES[theme.id] || ORGANZA_PALETTES.romance;
    _cChiffon.set(pal.chiffon);
    _cShade.set(pal.shade);
    _cSheen.set(pal.sheen);
    _cWire.set(pal.goldWire);

    if (dustMatRef.current) {
      const du = dustMatRef.current.uniforms;
      du.uTime.value = t;
      du.uGrowth.value = growthProgress;
      du.uProgress.value = progress;
      du.uPixelRatio.value = gl.getPixelRatio();
      du.uAudioEnergy.value = audioEnergy;
      du.uGold.value.lerp(_cChiffon, blend);
      du.uSparkle.value.lerp(_cWire, blend);
    }

    const clampedP = THREE.MathUtils.clamp(progress, 0, 1);
    const eased = 1 - Math.pow(1 - clampedP, 3);
    const nebulaWeight = 1 - eased;
    const growthHead = growthProgress * 1.06;

    for (let i = 0; i < focalBows.length; i++) {
      const bow = focalBows[i];
      const mesh = meshRefs.current[i];
      if (!mesh) continue;

      const rawReveal = THREE.MathUtils.clamp((growthHead - (bow.yNorm - 0.035)) / 0.12, 0, 1);
      const revealEase = easeOutCubic(rawReveal);

      const u = bow.material.uniforms;
      u.uTime.value = t;
      u.uProgress.value = progress;
      u.uReveal.value = revealEase;
      u.uAudioBass.value = audioBass;
      u.uAudioEnergy.value = audioEnergy;
      u.uAudioHigh.value = audioHigh;
      u.uChiffonCol.value.lerp(_cChiffon, blend);
      u.uShadeCol.value.lerp(_cShade, blend);
      u.uSheenCol.value.lerp(_cSheen, blend);
      u.uGoldWireCol.value.lerp(_cWire, blend);

      if (rawReveal <= 0.004) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;

      _pos.lerpVectors(bow.chaosPos, bow.targetPos, eased);
      if (nebulaWeight > 0.001) {
        _pos.y += Math.sin(t * 1.05 + bow.phase) * 0.26 * nebulaWeight;
        _pos.x += Math.cos(t * 0.80 + bow.phase) * 0.18 * nebulaWeight;
      }
      mesh.position.copy(_pos);

      _quat.slerpQuaternions(bow.chaosQuat, bow.targetQuat, eased);
      if (nebulaWeight > 0.001) {
        _euler.set(
          Math.sin(t * 0.70 + bow.phase) * 0.10 * nebulaWeight,
          Math.cos(t * 0.58 + bow.phase) * 0.16 * nebulaWeight,
          Math.sin(t * 0.82 + bow.phase) * 0.08 * nebulaWeight
        );
        _driftQuat.setFromEuler(_euler);
        _quat.multiply(_driftQuat);
      }
      mesh.quaternion.copy(_quat);

      // Gentle silk unfurling from 0.78 -> 1.0 as the opening comet passes
      const unfurlScale = (0.78 + 0.22 * revealEase) * (1.0 + audioBass * 0.018);
      mesh.scale.setScalar(unfurlScale);
    }
  });

  return (
    <group>
      {focalBows.map((bow, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            meshRefs.current[idx] = el;
          }}
          geometry={bow.geometry}
          material={bow.material}
          frustumCulled={false}
          renderOrder={2}
        />
      ))}

      {/* Whisper-fine champagne dust glints along the two couture streamers */}
      <points geometry={dustGeo} frustumCulled={false} renderOrder={3}>
        <shaderMaterial
          ref={dustMatRef}
          vertexShader={whisperDustVertexShader}
          fragmentShader={whisperDustFragmentShader}
          uniforms={dustUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
};
