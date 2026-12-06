import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';

const BURST_SLOTS = 8;
const RAYS_PER_BURST = 180;
const TRAIL_SEGMENTS = 8;
const TOTAL_HEADS = BURST_SLOTS * RAYS_PER_BURST;
const TOTAL_LINE_VERTS = BURST_SLOTS * RAYS_PER_BURST * TRAIL_SEGMENTS * 2;

// Slot morphology schedule:
// 0 = Double Romantic Heart, 1 = Fairy-Tale 5-Pointed Star, 2 = Dual-Ring Crown,
// 3 = Crisp Chrysanthemum, 4 = Double Romantic Heart, 5 = Golden Willow Cascade,
// 6 = Fairy-Tale 5-Pointed Star, 7 = Crisp Chrysanthemum
const SLOT_STYLES = [0, 1, 2, 3, 0, 4, 1, 3] as const;

// Frequency-band slot pools:
// Low (Bass/Drums) -> Golden Willow Cascade (5) & Crisp Chrysanthemum (3, 7)
// Mid (Vocals/Chords) -> Double Romantic Heart (0, 4) & Dual-Ring Crown (2)
// High (Melody/Cymbals) -> Fairy-Tale 5-Pointed Star (1, 6)
const BASS_SLOT_POOL = [5, 3, 7] as const;
const MID_SLOT_POOL = [0, 4, 2] as const;
const HIGH_SLOT_POOL = [1, 6] as const;

type FireworkBand = 'bass' | 'mid' | 'high' | 'ambient';

interface LaunchOptions {
  sideBias?: number;
  preferredSlot?: number;
  band?: FireworkBand;
  strength?: number;
}

const SHARED_SLOT_UNIFORMS_AND_EVAL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uOrigins[${BURST_SLOTS}];
  uniform vec3 uRights[${BURST_SLOTS}];
  uniform vec3 uUps[${BURST_SLOTS}];
  uniform vec3 uForwards[${BURST_SLOTS}];
  uniform float uAges[${BURST_SLOTS}];
  uniform vec3 uColorsA[${BURST_SLOTS}];
  uniform vec3 uColorsB[${BURST_SLOTS}];
  uniform float uScales[${BURST_SLOTS}];

  void fetchSlot(
    int slot,
    out vec3 origin,
    out vec3 rightV,
    out vec3 upV,
    out vec3 fwdV,
    out float age,
    out vec3 colA,
    out vec3 colB,
    out float bScale
  ) {
    origin = uOrigins[0];
    rightV = uRights[0];
    upV = uUps[0];
    fwdV = uForwards[0];
    age = uAges[0];
    colA = uColorsA[0];
    colB = uColorsB[0];
    bScale = uScales[0];

    for (int i = 1; i < ${BURST_SLOTS}; i++) {
      if (i == slot) {
        origin = uOrigins[i];
        rightV = uRights[i];
        upV = uUps[i];
        fwdV = uForwards[i];
        age = uAges[i];
        colA = uColorsA[i];
        colB = uColorsB[i];
        bScale = uScales[i];
      }
    }
  }

  vec3 evalBallisticPos(
    vec3 origin,
    vec3 worldDir,
    float speed,
    float bScale,
    float gravMul,
    float t
  ) {
    // Crisp high-velocity burst deceleration + delicate realistic arc
    float drag = 1.0 - exp(-t * 4.35);
    vec3 pos = origin + worldDir * (drag * speed * bScale);
    pos.y -= 1.72 * gravMul * t * t;
    return pos;
  }
`;

// Pass 1: Continuous 8-Segment Razor-Sharp Filament Streaks (LineSegments)
const filamentVertexShader = /* glsl */ `
  ${SHARED_SLOT_UNIFORMS_AND_EVAL}

  attribute float aSlot;
  attribute vec3 aLocalDir;
  attribute float aSpeed;
  attribute float aColorMix;
  attribute float aGravMul;
  attribute float aTrailLen;
  attribute float aSparkPhase;
  attribute float aTrailFrac;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, rightV, upV, fwdV, colA, colB;
    float age, bScale;
    fetchSlot(slot, origin, rightV, upV, fwdV, age, colA, colB, bScale);

    if (age <= 0.002 || age >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec3 worldDir = rightV * aLocalDir.x + upV * aLocalDir.y + fwdV * aLocalDir.z;

    // Sample continuous point along exact ballistic arc from moving head (0.0) to tail (1.0)
    float tailAge = max(0.0, age - aTrailLen);
    float sampleT = mix(age, tailAge, aTrailFrac);
    vec3 pos = evalBallisticPos(origin, worldDir, aSpeed, bScale, aGravMul, sampleT);

    float fadeIn = smoothstep(0.0, 0.05, age);
    float fadeOut = 1.0 - smoothstep(0.56, 1.0, age);
    float tailTapering = pow(max(0.0, 1.0 - aTrailFrac), 1.9);
    float crackle = 0.84 + 0.16 * sin(uTime * 22.0 + aSparkPhase * 15.0);

    // High-saturation Disney Castle jewel color with subtle incandescent tip (no whiteout blur)
    vec3 baseCol = mix(colA, colB, aColorMix);
    float tipHot = (1.0 - aTrailFrac) * (1.0 - aTrailFrac);
    float initFlash = exp(-age * 16.0);
    vColor = mix(baseCol, vec3(1.0, 0.97, 0.92), tipHot * 0.28 + initFlash * 0.35) * (0.96 + tipHot * 0.24);
    vAlpha = fadeIn * fadeOut * tailTapering * crackle * 0.92;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const filamentFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.015) discard;
    gl_FragColor = vec4(vColor, clamp(vAlpha, 0.0, 1.0));
  }
`;

// Pass 2: Razor-Sharp Pinpoint Star Heads (Points locked identically to filament tips)
const headVertexShader = /* glsl */ `
  uniform float uPixelRatio;
  ${SHARED_SLOT_UNIFORMS_AND_EVAL}

  attribute float aSlot;
  attribute vec3 aLocalDir;
  attribute float aSpeed;
  attribute float aColorMix;
  attribute float aGravMul;
  attribute float aSparkPhase;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlint;

  void main() {
    int slot = int(aSlot + 0.5);
    vec3 origin, rightV, upV, fwdV, colA, colB;
    float age, bScale;
    fetchSlot(slot, origin, rightV, upV, fwdV, age, colA, colB, bScale);

    if (age <= 0.002 || age >= 1.0) {
      vAlpha = 0.0;
      vColor = vec3(0.0);
      vGlint = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    vec3 worldDir = rightV * aLocalDir.x + upV * aLocalDir.y + fwdV * aLocalDir.z;
    vec3 pos = evalBallisticPos(origin, worldDir, aSpeed, bScale, aGravMul, age);

    float fadeIn = smoothstep(0.0, 0.04, age);
    float fadeOut = 1.0 - smoothstep(0.54, 1.0, age);
    // Crisp high-frequency diamond twinkle during late cascade
    float latePhase = smoothstep(0.42, 0.85, age);
    float twinkle = mix(1.0, 0.55 + 0.45 * sin(uTime * 28.0 + aSparkPhase * 19.0), latePhase);

    vec3 baseCol = mix(colA, colB, aColorMix);
    float initFlash = exp(-age * 14.0);
    // Saturated vivid hue with a pinpoint diamond core just kissing Bloom threshold
    vColor = mix(baseCol, vec3(1.0, 0.98, 0.94), 0.32 + initFlash * 0.45) * (1.26 + initFlash * 0.42);
    vAlpha = fadeIn * fadeOut * twinkle;
    vGlint = 0.72 + 0.28 * sin(uTime * 16.0 + aSparkPhase * 9.0);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    // Strictly bounded small pinpoint sprite (2.2px - 8.2px) so heads NEVER turn into blurry blobs
    float basePt = mix(5.8, 3.0, age) * (0.85 + 0.25 * aColorMix);
    gl_PointSize = clamp(basePt * uPixelRatio * (24.0 / max(10.0, -mvPos.z)), 2.2, 8.2);
  }
`;

const headFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlint;

  void main() {
    if (vAlpha < 0.015) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Ultra-sharp diamond core + razor-fine 4-point Disney star spikes (ZERO mushy wide halo!)
    float core = exp(-d * 19.0);
    float spikes = (exp(-abs(uv.x) * 34.0) * exp(-abs(uv.y) * 6.5)
                  + exp(-abs(uv.y) * 34.0) * exp(-abs(uv.x) * 6.5)) * 0.68 * vGlint;

    float intensity = core + spikes;
    float finalAlpha = clamp(intensity * vAlpha, 0.0, 1.0);
    if (finalAlpha < 0.02) discard;
    gl_FragColor = vec4(vColor, finalAlpha);
  }
`;

// Crisp Needle-Fine Shooting Star / Meteor Trail Shader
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
    // Crisp incandescent diamond head at vUv.x = 1.0 tapering into a needle-fine streak toward 0.0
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
 * High-saturation Disney Castle jewel-tone firework pairs per theme.
 */
const getThemeFireworkPairs = (theme: TreeThemeConfig): Array<[string, string]> => {
  if (theme.id === 'volt') {
    return [
      ['#F3D2A2', '#FFF6E8'],
      ['#E8B696', '#FBE8C8'],
      ['#DFB8C4', '#F5DFBA'],
      ['#FFE4B5', '#FFFFFF'],
    ];
  }
  if (theme.id === 'frozen') {
    return [
      ['#A8D4F0', '#FFFFFF'],
      ['#B8CEEA', '#E3DCF5'],
      ['#C8E2F4', '#F5E4C3'],
      ['#C4CBE8', '#F8E3EB'],
    ];
  }
  // French Cream Winter-Night default: Champagne Gold, Blush Rose, Pearl Cream, Soft Mauve-Rose
  return [
    ['#F09BB8', '#F7D9A8'],
    ['#F5C2D2', '#FFF4E2'],
    ['#F7D59C', '#FFFBF4'],
    ['#DF9FD0', '#F9D6C4'],
    ['#F2A8C2', '#F5E0B5'],
  ];
};

interface RaySpec {
  lx: number;
  ly: number;
  lz: number;
  speed: number;
  colorMix: number;
  gravMul: number;
  trailLen: number;
  phase: number;
}

/**
 * Generates razor-sharp, recognizable Disney Castle burst silhouettes in local burst space
 * (XY = facing plane toward center stage, Z = subtle 3D depth).
 */
const buildBurstRays = (style: number, count: number): RaySpec[] => {
  const rays: RaySpec[] = [];

  if (style === 0) {
    // 0: DOUBLE ROMANTIC HEART (Outer vivid heart + inner champagne-gold heart + center sparkles)
    const outerCount = Math.floor(count * 0.62);
    const innerCount = Math.floor(count * 0.28);
    const coreCount = count - outerCount - innerCount;

    for (let i = 0; i < outerCount; i++) {
      const a = (i / outerCount) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(a), 3);
      const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      const nx = hx / 16.5;
      const ny = (hy + 2.2) / 16.5;
      const mag = Math.hypot(nx, ny);
      const nz = (Math.random() - 0.5) * 0.1;
      const len = Math.hypot(nx, ny, nz) || 1;
      rays.push({
        lx: nx / len,
        ly: ny / len,
        lz: nz / len,
        speed: mag * (1.02 + (Math.random() - 0.5) * 0.04),
        colorMix: 0.08 + Math.random() * 0.14,
        gravMul: 0.42,
        trailLen: 0.2,
        phase: Math.random() * Math.PI * 2,
      });
    }

    for (let i = 0; i < innerCount; i++) {
      const a = (i / innerCount) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(a), 3);
      const hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      const nx = hx / 16.5;
      const ny = (hy + 2.2) / 16.5;
      const mag = Math.hypot(nx, ny);
      const nz = (Math.random() - 0.5) * 0.09;
      const len = Math.hypot(nx, ny, nz) || 1;
      rays.push({
        lx: nx / len,
        ly: ny / len,
        lz: nz / len,
        speed: mag * (0.58 + (Math.random() - 0.5) * 0.04),
        colorMix: 0.85 + Math.random() * 0.15,
        gravMul: 0.38,
        trailLen: 0.18,
        phase: Math.random() * Math.PI * 2,
      });
    }

    for (let i = 0; i < coreCount; i++) {
      const a = (i / coreCount) * Math.PI * 2;
      rays.push({
        lx: Math.cos(a),
        ly: Math.sin(a),
        lz: (Math.random() - 0.5) * 0.25,
        speed: 0.25 + Math.random() * 0.18,
        colorMix: 0.95,
        gravMul: 0.48,
        trailLen: 0.16,
        phase: Math.random() * Math.PI * 2,
      });
    }
    return rays;
  }

  if (style === 1) {
    // 1: FAIRY-TALE FIVE-POINTED STARBURST (Crisp 5-point star outline + radiant golden center spokes)
    const starPts = 5;
    const outerR = 1.05;
    const innerR = 0.44;
    const verts: Array<[number, number]> = [];
    for (let k = 0; k < starPts * 2; k++) {
      const ang = Math.PI / 2 + (k * Math.PI) / starPts;
      const r = k % 2 === 0 ? outerR : innerR;
      verts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
    }

    const edgeCount = Math.floor(count * 0.66);
    const spokeCount = count - edgeCount;
    const totalEdges = verts.length;

    for (let i = 0; i < edgeCount; i++) {
      const f = (i / edgeCount) * totalEdges;
      const eIdx = Math.floor(f) % totalEdges;
      const frac = f - Math.floor(f);
      const p0 = verts[eIdx];
      const p1 = verts[(eIdx + 1) % totalEdges];
      const px = p0[0] + (p1[0] - p0[0]) * frac;
      const py = p0[1] + (p1[1] - p0[1]) * frac;
      const pz = (Math.random() - 0.5) * 0.08;
      const mag = Math.hypot(px, py);
      const len = Math.hypot(px, py, pz) || 1;
      rays.push({
        lx: px / len,
        ly: py / len,
        lz: pz / len,
        speed: mag * (1.0 + (Math.random() - 0.5) * 0.03),
        colorMix: 0.12 + (eIdx % 2) * 0.15,
        gravMul: 0.4,
        trailLen: 0.21,
        phase: Math.random() * Math.PI * 2,
      });
    }

    // Golden radiant center bursts & star-tip beams
    for (let i = 0; i < spokeCount; i++) {
      const a = (i / spokeCount) * Math.PI * 2;
      const isMainTip = i % Math.max(1, Math.floor(spokeCount / 5)) === 0;
      const z = (Math.random() - 0.5) * 0.32;
      const x = Math.cos(a);
      const y = Math.sin(a);
      const len = Math.hypot(x, y, z) || 1;
      rays.push({
        lx: x / len,
        ly: y / len,
        lz: z / len,
        speed: isMainTip ? 1.12 : 0.34 + Math.random() * 0.3,
        colorMix: 0.88 + Math.random() * 0.12,
        gravMul: 0.55,
        trailLen: 0.24,
        phase: Math.random() * Math.PI * 2,
      });
    }
    return rays;
  }

  if (style === 2) {
    // 2: DUAL-RING HALO CROWN (Two crisp tilted jewel rings + diamond center burst)
    const ring1Count = Math.floor(count * 0.48);
    const ring2Count = Math.floor(count * 0.32);
    const coreCount = count - ring1Count - ring2Count;

    for (let i = 0; i < ring1Count; i++) {
      const a = (i / ring1Count) * Math.PI * 2;
      const tilt = 0.34;
      const lx = Math.cos(a);
      const ly = Math.sin(a) * Math.cos(tilt);
      const lz = Math.sin(a) * Math.sin(tilt);
      rays.push({
        lx,
        ly,
        lz,
        speed: 1.04 + (Math.random() - 0.5) * 0.04,
        colorMix: 0.06 + Math.random() * 0.12,
        gravMul: 0.56,
        trailLen: 0.23,
        phase: Math.random() * Math.PI * 2,
      });
    }

    for (let i = 0; i < ring2Count; i++) {
      const a = (i / ring2Count) * Math.PI * 2;
      const tilt = -0.52;
      const lx = Math.cos(a);
      const ly = Math.sin(a) * Math.cos(tilt);
      const lz = Math.sin(a) * Math.sin(tilt);
      rays.push({
        lx,
        ly,
        lz,
        speed: 0.68 + (Math.random() - 0.5) * 0.04,
        colorMix: 0.88 + Math.random() * 0.12,
        gravMul: 0.52,
        trailLen: 0.22,
        phase: Math.random() * Math.PI * 2,
      });
    }

    for (let i = 0; i < coreCount; i++) {
      const u = (i + 0.5) / coreCount;
      const theta = Math.PI * (3 - Math.sqrt(5)) * i;
      const phi = Math.acos(1 - 2 * u);
      rays.push({
        lx: Math.sin(phi) * Math.cos(theta),
        ly: Math.cos(phi),
        lz: Math.sin(phi) * Math.sin(theta),
        speed: 0.38 + Math.random() * 0.2,
        colorMix: 0.5,
        gravMul: 0.72,
        trailLen: 0.2,
        phase: Math.random() * Math.PI * 2,
      });
    }
    return rays;
  }

  // 3 = CRISP CHRYSANTHEMUM (Symmetrical jewel sphere), 4 = GOLDEN WILLOW CASCADE
  const isWillow = style === 4;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const phi = Math.acos(1 - 2 * u);
    const theta = goldenAngle * i + (Math.random() - 0.5) * 0.12;
    const lx = Math.sin(phi) * Math.cos(theta);
    const ly = Math.cos(phi);
    const lz = Math.sin(phi) * Math.sin(theta);

    // Outer symmetrical shell + subtle inner jewel layer for Chrysanthemum
    const isInner = !isWillow && i % 4 === 0;
    rays.push({
      lx,
      ly,
      lz,
      speed: isWillow
        ? 0.82 + Math.random() * 0.36
        : isInner
        ? 0.56 + Math.random() * 0.1
        : 0.96 + (Math.random() - 0.5) * 0.09,
      colorMix: isWillow ? 0.82 + Math.random() * 0.18 : isInner ? 0.92 : 0.1 + Math.random() * 0.2,
      gravMul: isWillow ? 1.55 : 0.78,
      trailLen: isWillow ? 0.34 : 0.26,
      phase: Math.random() * Math.PI * 2,
    });
  }
  return rays;
};

const _originTmp = new THREE.Vector3();
const _fwdTmp = new THREE.Vector3();
const _rightTmp = new THREE.Vector3();
const _upTmp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

export const EncoreFireworks: React.FC<EncoreFireworksProps> = ({ busRef, theme }) => {
  const filamentMatRef = useRef<THREE.ShaderMaterial>(null);
  const headMatRef = useRef<THREE.ShaderMaterial>(null);

  const slotAgesRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS));
  const slotSpeedsRef = useRef<Float32Array>(new Float32Array(BURST_SLOTS).fill(0.42));
  const nextSlotRef = useRef(0);
  const bandCursorsRef = useRef({ bass: 0, mid: 0, high: 0 });
  const flankSignRef = useRef(1);
  const autoTimerRef = useRef(0.95);
  const musicIdleTimerRef = useRef(2.4);
  const bassCooldownRef = useRef(0);
  const midCooldownRef = useRef(0);
  const highCooldownRef = useRef(0);
  const globalCooldownRef = useRef(0);
  const climaxCooldownRef = useRef(0);
  const meteorHighCooldownRef = useRef(0);
  const lastManualNonceRef = useRef(0);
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
      cooldown: 1.5 + i * 2.6,
    }));
  }

  // Build paired static GPU buffers: Pass 1 (LineSegments continuous trails) + Pass 2 (Points sharp star tips)
  const { filamentGeo, headGeo } = useMemo(() => {
    const linePos = new Float32Array(TOTAL_LINE_VERTS * 3);
    const lineSlots = new Float32Array(TOTAL_LINE_VERTS);
    const lineDirs = new Float32Array(TOTAL_LINE_VERTS * 3);
    const lineSpeeds = new Float32Array(TOTAL_LINE_VERTS);
    const lineColorMixes = new Float32Array(TOTAL_LINE_VERTS);
    const lineGravMuls = new Float32Array(TOTAL_LINE_VERTS);
    const lineTrailLens = new Float32Array(TOTAL_LINE_VERTS);
    const linePhases = new Float32Array(TOTAL_LINE_VERTS);
    const lineTrailFracs = new Float32Array(TOTAL_LINE_VERTS);

    const headPos = new Float32Array(TOTAL_HEADS * 3);
    const headSlots = new Float32Array(TOTAL_HEADS);
    const headDirs = new Float32Array(TOTAL_HEADS * 3);
    const headSpeeds = new Float32Array(TOTAL_HEADS);
    const headColorMixes = new Float32Array(TOTAL_HEADS);
    const headGravMuls = new Float32Array(TOTAL_HEADS);
    const headPhases = new Float32Array(TOTAL_HEADS);

    let lIdx = 0;
    let hIdx = 0;

    for (let s = 0; s < BURST_SLOTS; s++) {
      const rays = buildBurstRays(SLOT_STYLES[s], RAYS_PER_BURST);
      for (let r = 0; r < rays.length; r++) {
        const ray = rays[r];

        // Pass 2 head vertex
        headSlots[hIdx] = s;
        headDirs[hIdx * 3] = ray.lx;
        headDirs[hIdx * 3 + 1] = ray.ly;
        headDirs[hIdx * 3 + 2] = ray.lz;
        headSpeeds[hIdx] = ray.speed;
        headColorMixes[hIdx] = ray.colorMix;
        headGravMuls[hIdx] = ray.gravMul;
        headPhases[hIdx] = ray.phase;
        hIdx++;

        // Pass 1 connected 8-segment filament along ballistic trail
        for (let seg = 0; seg < TRAIL_SEGMENTS; seg++) {
          const f0 = seg / TRAIL_SEGMENTS;
          const f1 = (seg + 1) / TRAIL_SEGMENTS;
          for (let end = 0; end < 2; end++) {
            lineSlots[lIdx] = s;
            lineDirs[lIdx * 3] = ray.lx;
            lineDirs[lIdx * 3 + 1] = ray.ly;
            lineDirs[lIdx * 3 + 2] = ray.lz;
            lineSpeeds[lIdx] = ray.speed;
            lineColorMixes[lIdx] = ray.colorMix;
            lineGravMuls[lIdx] = ray.gravMul;
            lineTrailLens[lIdx] = ray.trailLen;
            linePhases[lIdx] = ray.phase;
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
    fGeo.setAttribute('aSpeed', new THREE.BufferAttribute(lineSpeeds, 1));
    fGeo.setAttribute('aColorMix', new THREE.BufferAttribute(lineColorMixes, 1));
    fGeo.setAttribute('aGravMul', new THREE.BufferAttribute(lineGravMuls, 1));
    fGeo.setAttribute('aTrailLen', new THREE.BufferAttribute(lineTrailLens, 1));
    fGeo.setAttribute('aSparkPhase', new THREE.BufferAttribute(linePhases, 1));
    fGeo.setAttribute('aTrailFrac', new THREE.BufferAttribute(lineTrailFracs, 1));

    const hGeo = new THREE.BufferGeometry();
    hGeo.setAttribute('position', new THREE.BufferAttribute(headPos, 3));
    hGeo.setAttribute('aSlot', new THREE.BufferAttribute(headSlots, 1));
    hGeo.setAttribute('aLocalDir', new THREE.BufferAttribute(headDirs, 3));
    hGeo.setAttribute('aSpeed', new THREE.BufferAttribute(headSpeeds, 1));
    hGeo.setAttribute('aColorMix', new THREE.BufferAttribute(headColorMixes, 1));
    hGeo.setAttribute('aGravMul', new THREE.BufferAttribute(headGravMuls, 1));
    hGeo.setAttribute('aSparkPhase', new THREE.BufferAttribute(headPhases, 1));

    return { filamentGeo: fGeo, headGeo: hGeo };
  }, []);

  // Shared array objects referenced by both filament & head ShaderMaterials for zero-drift synchronization
  const sharedUniforms = useMemo(() => {
    const origins = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, 14, -28));
    const rights = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(1, 0, 0));
    const ups = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, 1, 0));
    const forwards = Array.from({ length: BURST_SLOTS }, () => new THREE.Vector3(0, 0, 1));
    const ages = Array.from({ length: BURST_SLOTS }, () => 0);
    const colorsA = Array.from({ length: BURST_SLOTS }, () => new THREE.Color('#FF2E93'));
    const colorsB = Array.from({ length: BURST_SLOTS }, () => new THREE.Color('#FFD166'));
    const scales = Array.from({ length: BURST_SLOTS }, () => 4.1);

    const base = {
      uTime: { value: 0 },
      uOrigins: { value: origins },
      uRights: { value: rights },
      uUps: { value: ups },
      uForwards: { value: forwards },
      uAges: { value: ages },
      uColorsA: { value: colorsA },
      uColorsB: { value: colorsB },
      uScales: { value: scales },
    };

    return {
      filamentUniforms: { ...base },
      headUniforms: {
        ...base,
        uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      },
      origins,
      rights,
      ups,
      forwards,
      ages,
      colorsA,
      colorsB,
      scales,
    };
  }, []);

  // Narrower razor-sharp shooting star ribbon
  const meteorGeo = useMemo(() => new THREE.PlaneGeometry(4.8, 0.075), []);
  const meteorUniformList = useMemo(
    () =>
      Array.from({ length: 6 }, () => ({
        uColor: { value: new THREE.Color('#FBCFE8') },
        uOpacity: { value: 0 },
      })),
    []
  );

  useEffect(() => {
    return () => {
      filamentGeo.dispose();
      headGeo.dispose();
      meteorGeo.dispose();
    };
  }, [filamentGeo, headGeo, meteorGeo]);

  const pickSlotFromPool = (pool: readonly number[], bandKey: 'bass' | 'mid' | 'high'): number | null => {
    const startCursor = bandCursorsRef.current[bandKey] % pool.length;
    // Prefer an idle slot first so active blooms never pop out prematurely
    for (let offset = 0; offset < pool.length; offset++) {
      const idx = (startCursor + offset) % pool.length;
      const candidate = pool[idx];
      if (slotAgesRef.current[candidate] <= 0.002) {
        bandCursorsRef.current[bandKey] = (idx + 1) % pool.length;
        return candidate;
      }
    }
    // Otherwise recycle the oldest slot in this pool only if it has already mostly faded (> 58%)
    let oldestSlot = -1;
    let oldestAge = 0.58;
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
        const az = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
        const dist = 42 + Math.random() * 14;
        const startY = 20.5 + Math.random() * 10;
        m.start.set(Math.cos(az) * dist, startY, Math.sin(az) * dist);

        const dirSign = Math.random() < 0.5 ? 1 : -1;
        const tangX = -Math.sin(az) * dirSign;
        const tangZ = Math.cos(az) * dirSign;
        m.dir.set(tangX * 0.86, -0.46, tangZ * 0.86).normalize();
        m.speed = 28 + Math.random() * 12;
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
    const strength = THREE.MathUtils.clamp(opts.strength ?? 0.5, 0, 1);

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
      slot = nextSlotRef.current;
      nextSlotRef.current = (slot + 1) % BURST_SLOTS;
    }

    if (slot === null) return false;

    // Band-tailored distant sky framing (preserves French-cream editorial composition)
    let sideBias = opts.sideBias;
    let dist = 25 + Math.random() * 10;
    let height = 10.5 + Math.random() * 6.8;
    let scale = 3.5 + Math.random() * 1.35;
    let speed = 0.36 + Math.random() * 0.1;

    if (band === 'bass') {
      if (sideBias === undefined) {
        flankSignRef.current *= -1;
        sideBias = flankSignRef.current * (0.78 + Math.random() * 0.25);
      }
      dist = 25 + Math.random() * 8;
      height = 10.2 + Math.random() * 3.8;
      scale = 3.95 + strength * 1.15 + Math.random() * 0.32;
      speed = 0.31 + Math.random() * 0.065;
    } else if (band === 'mid') {
      if (sideBias === undefined) {
        sideBias = (Math.random() - 0.5) * 0.85;
      }
      dist = 26 + Math.random() * 8;
      height = 11.8 + Math.random() * 3.9;
      scale = 3.65 + strength * 0.9 + Math.random() * 0.28;
      speed = 0.36 + Math.random() * 0.07;
    } else if (band === 'high') {
      if (sideBias === undefined) {
        flankSignRef.current *= -1;
        sideBias = flankSignRef.current * (0.42 + Math.random() * 0.72);
      }
      dist = 28 + Math.random() * 9;
      height = 14.2 + Math.random() * 4.0;
      scale = 3.15 + strength * 0.78 + Math.random() * 0.25;
      speed = 0.43 + Math.random() * 0.08;
    }

    const baseAngle =
      sideBias !== undefined
        ? -Math.PI / 2 + sideBias * 0.56 + (Math.random() - 0.5) * 0.16
        : Math.random() * Math.PI * 2;

    _originTmp.set(Math.cos(baseAngle) * dist, height, Math.sin(baseAngle) * dist);
    sharedUniforms.origins[slot].copy(_originTmp);

    // Orient tangent basis toward arena center so Hearts & 5-Pointed Stars always read crystal-clear
    _fwdTmp.set(0, 2.5, 0).sub(_originTmp).normalize();
    _rightTmp.crossVectors(_worldUp, _fwdTmp).normalize();
    _upTmp.crossVectors(_fwdTmp, _rightTmp).normalize();

    sharedUniforms.forwards[slot].copy(_fwdTmp);
    sharedUniforms.rights[slot].copy(_rightTmp);
    sharedUniforms.ups[slot].copy(_upTmp);

    // Subtle band-aware color pairing selection within the active theme's curated palette
    const pairs = getThemeFireworkPairs(theme);
    let pairIdx = Math.floor(Math.random() * pairs.length);
    if (band === 'bass') {
      const bassPairs = [0, 2, 4];
      pairIdx = bassPairs[Math.floor(Math.random() * bassPairs.length)] % pairs.length;
    } else if (band === 'mid') {
      const midPairs = [1, 3, 5];
      pairIdx = midPairs[Math.floor(Math.random() * midPairs.length)] % pairs.length;
    } else if (band === 'high') {
      const highPairs = [3, 4, 5];
      pairIdx = highPairs[Math.floor(Math.random() * highPairs.length)] % pairs.length;
    }

    const pair = pairs[pairIdx];
    sharedUniforms.colorsA[slot].set(pair[0]);
    sharedUniforms.colorsB[slot].set(pair[1]);

    sharedUniforms.scales[slot] = scale;
    slotAgesRef.current[slot] = 0.003;
    slotSpeedsRef.current[slot] = speed;
    return true;
  };

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const {
      audioPlaying,
      audioEnergy,
      audioBassOnset,
      audioMidOnset,
      audioHighOnset,
      audioChorus,
      fireworkBurstNonce,
    } = busRef.current;

    // 1. Manual / Unleash iconic 3-shell volley: Heart + 5-Pointed Star + Dual-Ring Crown
    if (fireworkBurstNonce !== lastManualNonceRef.current) {
      lastManualNonceRef.current = fireworkBurstNonce;
      queuedVolleyRef.current.push(
        { delay: 0.0, options: { sideBias: -0.95, preferredSlot: 0, band: 'mid', strength: 0.85 } },
        { delay: 0.24, options: { sideBias: 0.0, preferredSlot: 1, band: 'high', strength: 0.85 } },
        { delay: 0.48, options: { sideBias: 0.95, preferredSlot: 2, band: 'mid', strength: 0.85 } }
      );
    }

    for (let i = queuedVolleyRef.current.length - 1; i >= 0; i--) {
      queuedVolleyRef.current[i].delay -= delta;
      if (queuedVolleyRef.current[i].delay <= 0) {
        const item = queuedVolleyRef.current[i];
        launchBurst(item.options);
        queuedVolleyRef.current.splice(i, 1);
      }
    }

    // 2. Dual-Mode Firework Choreography
    if (audioPlaying) {
      // Precision 3-Band Spectral Onset Choreography when music is playing
      bassCooldownRef.current = Math.max(0, bassCooldownRef.current - delta);
      midCooldownRef.current = Math.max(0, midCooldownRef.current - delta);
      highCooldownRef.current = Math.max(0, highCooldownRef.current - delta);
      globalCooldownRef.current = Math.max(0, globalCooldownRef.current - delta);
      climaxCooldownRef.current = Math.max(0, climaxCooldownRef.current - delta);
      meteorHighCooldownRef.current = Math.max(0, meteorHighCooldownRef.current - delta);
      musicIdleTimerRef.current -= delta;

      const chorus = THREE.MathUtils.clamp(audioChorus, 0, 1);
      const minGlobalGap = THREE.MathUtils.lerp(0.26, 0.14, chorus);
      const bassGap = THREE.MathUtils.lerp(1.12, 0.56, chorus);
      const midGap = THREE.MathUtils.lerp(1.22, 0.64, chorus);
      const highGap = THREE.MathUtils.lerp(1.04, 0.5, chorus);

      // Chorus Climax Twin-Bloom: synchronized strong bass + mid swell launches balanced L+R pair
      if (
        chorus > 0.58 &&
        audioBassOnset > 0.54 &&
        audioMidOnset > 0.36 &&
        climaxCooldownRef.current <= 0 &&
        globalCooldownRef.current <= 0
      ) {
        const launched = launchBurst({ band: 'bass', sideBias: -0.92, strength: audioBassOnset });
        if (launched) {
          queuedVolleyRef.current.push({
            delay: 0.14,
            options: { band: 'mid', sideBias: 0.88, strength: audioMidOnset },
          });
          bassCooldownRef.current = bassGap * 1.15;
          midCooldownRef.current = midGap * 1.15;
          globalCooldownRef.current = minGlobalGap * 1.4;
          climaxCooldownRef.current = 3.2;
          musicIdleTimerRef.current = 3.6;
        }
      } else if (globalCooldownRef.current <= 0) {
        // Prioritize strongest ready band onset on this frame
        let fired = false;

        if (audioBassOnset > 0.22 && bassCooldownRef.current <= 0) {
          if (launchBurst({ band: 'bass', strength: audioBassOnset })) {
            bassCooldownRef.current = bassGap;
            globalCooldownRef.current = minGlobalGap;
            musicIdleTimerRef.current = 3.6;
            fired = true;
          }
        }

        if (!fired && audioMidOnset > 0.22 && midCooldownRef.current <= 0) {
          if (launchBurst({ band: 'mid', strength: audioMidOnset })) {
            midCooldownRef.current = midGap;
            globalCooldownRef.current = minGlobalGap;
            musicIdleTimerRef.current = 3.6;
            fired = true;
          }
        }

        if (!fired && audioHighOnset > 0.22 && highCooldownRef.current <= 0) {
          if (launchBurst({ band: 'high', strength: audioHighOnset })) {
            highCooldownRef.current = highGap;
            globalCooldownRef.current = minGlobalGap;
            musicIdleTimerRef.current = 3.6;
            fired = true;
          }
        }
      }

      // High-frequency celesta/cymbal accents also trigger a needle-fine diagonal shooting star
      if (audioHighOnset > 0.34 && meteorHighCooldownRef.current <= 0) {
        if (triggerShootingStar()) {
          meteorHighCooldownRef.current = THREE.MathUtils.lerp(1.65, 0.72, chorus);
        }
      }

      // Gentle breath fallback during ultra-quiet whisper bridges (>3.6s without any beat spike)
      if (musicIdleTimerRef.current <= 0) {
        launchBurst({ band: 'mid', strength: 0.35 });
        musicIdleTimerRef.current = 3.4 + Math.random() * 1.0;
      }
    } else {
      // Music paused / off: preserve the serene 2.3–3.6s ambient cadence
      autoTimerRef.current -= delta;
      if (autoTimerRef.current <= 0) {
        launchBurst({ band: 'ambient' });
        autoTimerRef.current = 2.3 + Math.random() * 1.3;
      }
    }

    // 3. Synchronize shared GPU uniforms for both Filament & Pinpoint Head passes
    sharedUniforms.filamentUniforms.uTime.value = t;
    sharedUniforms.headUniforms.uTime.value = t;
    sharedUniforms.headUniforms.uPixelRatio.value = gl.getPixelRatio();

    for (let i = 0; i < BURST_SLOTS; i++) {
      if (slotAgesRef.current[i] > 0) {
        slotAgesRef.current[i] += delta * slotSpeedsRef.current[i];
        if (slotAgesRef.current[i] >= 1.0) {
          slotAgesRef.current[i] = 0;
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
        // When music is playing, shooting stars are primarily summoned by high-frequency chimes
        const passiveRate = audioPlaying ? 0.38 + audioEnergy * 0.25 : 1.0;
        m.cooldown -= delta * passiveRate;
        m.mesh.visible = false;
        if (m.cooldown <= 0) {
          m.active = true;
          m.age = 0;
          m.duration = 0.95 + Math.random() * 0.5;
          const az = Math.random() * Math.PI * 2;
          const dist = 44 + Math.random() * 14;
          const startY = 20 + Math.random() * 11;
          m.start.set(Math.cos(az) * dist, startY, Math.sin(az) * dist);

          const tangX = -Math.sin(az);
          const tangZ = Math.cos(az);
          m.dir.set(tangX * 0.86, -0.46, tangZ * 0.86).normalize();
          m.speed = 26 + Math.random() * 13;
          m.mat.uniforms.uColor.value.set(
            i % 2 === 0 ? theme.concert.beamPrimary : theme.concert.beamSecondary
          );
        }
        continue;
      }

      m.age += delta / m.duration;
      if (m.age >= 1) {
        m.active = false;
        m.cooldown = 3.0 + Math.random() * 4.8;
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

      const opacity = Math.sin(m.age * Math.PI) * 0.88;
      m.mat.uniforms.uOpacity.value = opacity;
    }
  });

  return (
    <group>
      {/* Pass 1: Continuous 8-Segment Razor-Sharp Filament Trails */}
      <lineSegments geometry={filamentGeo} frustumCulled={false} renderOrder={4}>
        <shaderMaterial
          ref={filamentMatRef}
          vertexShader={filamentVertexShader}
          fragmentShader={filamentFragmentShader}
          uniforms={sharedUniforms.filamentUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </lineSegments>

      {/* Pass 2: Pinpoint Diamond Star Tips locked to filament heads */}
      <points geometry={headGeo} frustumCulled={false} renderOrder={5}>
        <shaderMaterial
          ref={headMatRef}
          vertexShader={headVertexShader}
          fragmentShader={headFragmentShader}
          uniforms={sharedUniforms.headUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* Needle-Fine Night-Sky Shooting Stars */}
      {meteorUniformList.map((u, idx) => (
        <mesh
          key={`meteor-${idx}`}
          geometry={meteorGeo}
          visible={false}
          frustumCulled={false}
          renderOrder={3}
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
