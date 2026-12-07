import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';

const skyVertexShader = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const skyFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uAudioEnergy;
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uStarTint;
  uniform vec3 uGlowTint;
  uniform vec3 uAuroraPrimary;
  uniform vec3 uAuroraSecondary;
  uniform vec3 uMountainBody;
  uniform vec3 uMountainRim;

  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(17.1, 9.4);
      a *= 0.5;
    }
    return v;
  }

  // Ridged alpine noise for crisp distant snow-capped mountain silhouettes
  float ridgedMountain(float x) {
    float n1 = 1.0 - abs(noise(vec2(x * 2.2, 1.4)) * 2.0 - 1.0);
    float n2 = 1.0 - abs(noise(vec2(x * 5.3 + 4.7, 3.1)) * 2.0 - 1.0);
    float n3 = 1.0 - abs(noise(vec2(x * 11.4 + 9.2, 6.8)) * 2.0 - 1.0);
    return pow(n1, 1.45) * 0.62 + n2 * 0.26 + n3 * 0.12;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, -0.35, 1.0);
    float azimuth = atan(dir.z, dir.x); // -PI..PI

    // 1. Deep Obsidian-Velvet Cosmos Gradient
    vec3 col = mix(uHorizon, uMid, smoothstep(-0.18, 0.28, h));
    col = mix(col, uZenith, smoothstep(0.22, 0.85, h));

    // 2. Gossamer Silk Northern Aurora Curtains (subtle, airy, never overpowering the black-gold tree)
    // Seamless periodic azimuth wrap using sin/cos coordinates
    vec2 azCircle = vec2(cos(azimuth), sin(azimuth));
    float curtainWave = fbm(azCircle * 2.1 + vec2(uTime * 0.022, -uTime * 0.015));
    float ribbonPath = 0.24 + 0.11 * sin(azimuth * 2.0 + curtainWave * 2.6 - uTime * 0.08);
    float vertMask = smoothstep(ribbonPath - 0.14, ribbonPath - 0.01, h)
                   * (1.0 - smoothstep(ribbonPath + 0.02, ribbonPath + 0.34, h));

    // Fine vertical magnetic-field light rays inside the aurora drapery
    float rayFolds = noise(vec2(sin(azimuth * 3.0) * 14.0 + cos(azimuth * 2.0) * 11.0 + uTime * 0.14, h * 3.8));
    float rayDetail = smoothstep(0.32, 0.88, rayFolds);
    float auroraPatch = smoothstep(0.36, 0.78, fbm(azCircle * 1.45 + vec2(-uTime * 0.018, 2.3)));

    float auroraAlpha = vertMask * (0.45 + 0.55 * rayDetail) * auroraPatch * (0.16 + uAudioEnergy * 0.05);
    vec3 auroraCol = mix(uAuroraPrimary, uAuroraSecondary, smoothstep(ribbonPath - 0.06, ribbonPath + 0.18, h));
    col += auroraCol * auroraAlpha;

    // 3. Dual-Layer Crisp Distant Starfield scattered across pitch obsidian space
    float elev = asin(clamp(dir.y, -1.0, 1.0));
    float mountainOcc = smoothstep(0.01, 0.085, h);

    vec2 gridA = vec2(azimuth * 54.0, elev * 54.0);
    vec2 cellA = floor(gridA);
    vec2 uvA = fract(gridA) - 0.5;
    float rndA = hash(cellA);
    if (rndA > 0.945) {
      vec2 jitter = vec2(hash(cellA + 2.3) - 0.5, hash(cellA + 7.1) - 0.5) * 0.44;
      float d = length(uvA - jitter);
      float pin = exp(-d * 24.0);
      float twinkle = 0.65 + 0.35 * sin(uTime * (0.7 + rndA * 1.4) + rndA * 52.0);
      col += uStarTint * pin * twinkle * mountainOcc * 0.52;
    }

    vec2 gridB = vec2(azimuth * 28.0 + 4.1, elev * 28.0 - 2.7);
    vec2 cellB = floor(gridB);
    vec2 uvB = fract(gridB) - 0.5;
    float rndB = hash(cellB + 19.4);
    if (rndB > 0.972) {
      vec2 jitter = vec2(hash(cellB + 5.7) - 0.5, hash(cellB + 11.2) - 0.5) * 0.4;
      float d = length(uvB - jitter);
      float pin = exp(-d * 17.5);
      float twinkle = 0.62 + 0.38 * sin(uTime * (0.95 + rndB * 1.1) + rndB * 37.0);
      col += mix(uStarTint, uGlowTint, 0.35) * pin * twinkle * mountainOcc * 0.68;
    }

    // 4. Distant Snow-Capped Alpine Horizon Silhouette (two subtle depth ridges)
    // Periodic azimuth mapping avoids any seam at +/-PI
    float azCoordFar = sin(azimuth) * 1.8 + cos(azimuth * 2.0) * 1.15;
    float azCoordNear = cos(azimuth) * 2.1 - sin(azimuth * 2.0) * 1.35 + 7.4;

    float farPeakH = -0.018 + ridgedMountain(azCoordFar) * 0.088;
    float nearPeakH = -0.032 + ridgedMountain(azCoordNear) * 0.068;

    // Far alpine range with soft aurora/moonlit frosted snow crest
    float farMask = smoothstep(farPeakH + 0.0035, farPeakH - 0.0035, h) * smoothstep(-0.14, -0.03, h);
    float farRidgeRim = exp(-max(0.0, farPeakH - h) * 85.0) * farMask;
    vec3 farCol = mix(uMountainBody * 1.15, uMountainRim * 0.34, farRidgeRim * 0.85);
    col = mix(col, farCol, farMask * 0.82);

    // Nearer darker silhouette range dissolving smoothly into the obsidian star-sea floor
    float nearMask = smoothstep(nearPeakH + 0.003, nearPeakH - 0.003, h) * smoothstep(-0.15, -0.035, h);
    float nearRidgeRim = exp(-max(0.0, nearPeakH - h) * 105.0) * nearMask;
    float snowStreak = smoothstep(0.45, 0.82, noise(vec2(azCoordNear * 9.0, h * 36.0)));
    vec3 nearCol = mix(uMountainBody, uMountainRim * 0.28, nearRidgeRim * (0.65 + 0.35 * snowStreak));
    col = mix(col, nearCol, nearMask * 0.92);

    // Whisper-subtle horizon mist tying mountains seamlessly into the golden ripple sea
    float horizonGlow = exp(-abs(h + 0.042) * 11.0) * (0.042 + uAudioEnergy * 0.018);
    col += mix(uGlowTint, uAuroraPrimary, 0.28) * horizonGlow;

    // 5. 35mm optical film micro-dithering (zero dark-gradient banding)
    float grain = (hash(gl_FragCoord.xy + fract(uTime * 11.0) * 113.0) - 0.5) * 0.008;
    col += vec3(grain);

    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  }
`;

// Multi-Depth Floating Diamond Frost Specks surrounding the tree in obsidian space
const specksVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioEnergy;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  attribute float aPhase;
  attribute float aSize;
  attribute float aSpeed;
  attribute float aTint;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float yCycle = mod(pos.y - uTime * aSpeed * 0.24 + 14.0, 32.0) - 10.0;
    pos.y = yCycle;
    pos.x += sin(uTime * 0.26 + aPhase + pos.y * 0.14) * 0.42;
    pos.z += cos(uTime * 0.21 + aPhase * 1.3 + pos.y * 0.11) * 0.42;

    float twinkleRaw = sin(uTime * (1.0 + aSpeed * 1.2) + aPhase * 5.2);
    float twinkle = 0.52 + 0.48 * (0.5 + 0.5 * twinkleRaw);

    vColor = mix(uColorA, uColorB, aTint) * (0.88 + uAudioEnergy * 0.18);
    vAlpha = (0.32 + 0.42 * twinkle);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    gl_PointSize = clamp(aSize * uPixelRatio * (25.0 / max(6.0, -mvPos.z)), 1.05, 5.8);
  }
`;

const specksFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float core = exp(-d * 9.5);
    float halo = smoothstep(0.5, 0.1, d) * 0.32;
    float alpha = (core + halo) * vAlpha;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

// Whisper-Subtle Deep-Background Night Bokeh Dust
const bokehVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  attribute float aPhase;
  attribute float aSize;
  attribute float aSlot;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    pos.y += sin(uTime * 0.16 + aPhase) * 0.85;
    pos.x += cos(uTime * 0.12 + aPhase * 1.4) * 0.7;

    float breath = 0.65 + 0.35 * sin(uTime * 0.45 + aPhase * 2.1);
    vColor = mix(uColorA, uColorB, aSlot);
    vAlpha = 0.04 + 0.036 * breath;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    gl_PointSize = clamp(aSize * uPixelRatio * (28.0 / max(14.0, -mvPos.z)), 14.0, 56.0);
  }
`;

const bokehFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float fill = smoothstep(0.5, 0.14, d) * 0.65;
    float alpha = fill * vAlpha;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

interface ConcertBackdropProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _tZenith = new THREE.Color();
const _tMid = new THREE.Color();
const _tHorizon = new THREE.Color();
const _tStar = new THREE.Color();
const _tGlow = new THREE.Color();
const _tAuroraA = new THREE.Color();
const _tAuroraB = new THREE.Color();
const _tMtnBody = new THREE.Color();
const _tMtnRim = new THREE.Color();
const _bA = new THREE.Color();
const _bB = new THREE.Color();

/**
 * Obsidian Starfield Cosmos + Gossamer Silk Aurora + Distant Snow-Capped Alpine Horizon
 */
export const ConcertBackdrop: React.FC<ConcertBackdropProps> = ({ busRef, theme }) => {
  const skyMatRef = useRef<THREE.ShaderMaterial>(null);
  const specksMatRef = useRef<THREE.ShaderMaterial>(null);
  const bokehMatRef = useRef<THREE.ShaderMaterial>(null);

  const skyUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAudioEnergy: { value: 0 },
      uZenith: { value: new THREE.Color(theme.sky.zenith) },
      uMid: { value: new THREE.Color(theme.sky.mid) },
      uHorizon: { value: new THREE.Color(theme.sky.horizon) },
      uStarTint: { value: new THREE.Color(theme.star.core) },
      uGlowTint: { value: new THREE.Color(theme.pedestal.ring) },
      uAuroraPrimary: { value: new THREE.Color(theme.sky.auroraPrimary) },
      uAuroraSecondary: { value: new THREE.Color(theme.sky.auroraSecondary) },
      uMountainBody: { value: new THREE.Color(theme.sky.skylineColor) },
      uMountainRim: { value: new THREE.Color(theme.sky.skylineGlow) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const specksGeo = useMemo(() => {
    const count = 380;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const speeds = new Float32Array(count);
    const tints = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 7.5 + Math.pow(Math.random(), 0.72) * 34.0;
      const y = -8.0 + Math.random() * 28.0;

      positions[i * 3] = Math.cos(angle) * dist;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * dist;

      phases[i] = Math.random() * Math.PI * 2;
      sizes[i] = 1.0 + Math.pow(Math.random(), 1.6) * 3.0;
      speeds[i] = 0.35 + Math.random() * 0.95;
      tints[i] = Math.random();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tints, 1));
    return geo;
  }, []);

  const bokehGeo = useMemo(() => {
    const count = 32;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const slots = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const dist = 30 + Math.random() * 26;
      const y = -2.0 + Math.random() * 24;

      positions[i * 3] = Math.cos(angle) * dist;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * dist;

      phases[i] = Math.random() * Math.PI * 2;
      sizes[i] = 22 + Math.random() * 34;
      slots[i] = Math.random();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aSlot', new THREE.BufferAttribute(slots, 1));
    return geo;
  }, []);

  const specksUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uColorA: { value: new THREE.Color(theme.snow.color) },
      uColorB: { value: new THREE.Color(theme.pedestal.ring) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const bokehUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uColorA: { value: new THREE.Color(theme.concert.lightstickPrimary) },
      uColorB: { value: new THREE.Color(theme.concert.lightstickSecondary) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      specksGeo.dispose();
      bokehGeo.dispose();
    };
  }, [specksGeo, bokehGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const blend = 1 - Math.exp(-3.8 * delta);

    if (skyMatRef.current) {
      const u = skyMatRef.current.uniforms;
      u.uTime.value = t;
      u.uAudioEnergy.value = busRef.current.audioEnergy;

      _tZenith.set(theme.sky.zenith);
      _tMid.set(theme.sky.mid);
      _tHorizon.set(theme.sky.horizon);
      _tStar.set(theme.star.core);
      _tGlow.set(theme.pedestal.ring);
      _tAuroraA.set(theme.sky.auroraPrimary);
      _tAuroraB.set(theme.sky.auroraSecondary);
      _tMtnBody.set(theme.sky.skylineColor);
      _tMtnRim.set(theme.sky.skylineGlow);

      u.uZenith.value.lerp(_tZenith, blend);
      u.uMid.value.lerp(_tMid, blend);
      u.uHorizon.value.lerp(_tHorizon, blend);
      u.uStarTint.value.lerp(_tStar, blend);
      u.uGlowTint.value.lerp(_tGlow, blend);
      u.uAuroraPrimary.value.lerp(_tAuroraA, blend);
      u.uAuroraSecondary.value.lerp(_tAuroraB, blend);
      u.uMountainBody.value.lerp(_tMtnBody, blend);
      u.uMountainRim.value.lerp(_tMtnRim, blend);
    }

    if (specksMatRef.current) {
      const u = specksMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uAudioEnergy.value = busRef.current.audioEnergy;
      _bA.set(theme.snow.color);
      _bB.set(theme.pedestal.ring);
      u.uColorA.value.lerp(_bA, blend);
      u.uColorB.value.lerp(_bB, blend);
    }

    if (bokehMatRef.current) {
      const u = bokehMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      _bA.set(theme.concert.lightstickPrimary);
      _bB.set(theme.concert.lightstickSecondary);
      u.uColorA.value.lerp(_bA, blend);
      u.uColorB.value.lerp(_bB, blend);
    }
  });

  return (
    <group>
      {/* 1. Obsidian Cosmos + Subtle Northern Aurora Curtains + Distant Alpine Horizon */}
      <mesh renderOrder={-10} frustumCulled={false}>
        <sphereGeometry args={[92, 56, 36]} />
        <shaderMaterial
          ref={skyMatRef}
          vertexShader={skyVertexShader}
          fragmentShader={skyFragmentShader}
          uniforms={skyUniforms}
          side={THREE.BackSide}
          depthWrite={false}
          fog={false}
        />
      </mesh>

      {/* 2. Multi-Depth Drifting Diamond Frost Specks */}
      <points geometry={specksGeo} frustumCulled={false} renderOrder={-5}>
        <shaderMaterial
          ref={specksMatRef}
          vertexShader={specksVertexShader}
          fragmentShader={specksFragmentShader}
          uniforms={specksUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* 3. Whisper-Soft Deep Background Night Bokeh */}
      <points geometry={bokehGeo} frustumCulled={false} renderOrder={-4}>
        <shaderMaterial
          ref={bokehMatRef}
          vertexShader={bokehVertexShader}
          fragmentShader={bokehFragmentShader}
          uniforms={bokehUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
};
