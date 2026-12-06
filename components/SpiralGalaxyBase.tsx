import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_Y } from '../utils/geometry';

// --- 1. 7,500-Particle Swirling Logarithmic Spiral Galaxy Vortex encircling the mirror stage ---
const galaxyVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioBass;
  uniform float uAudioEnergy;
  uniform vec3 uInnerColor;
  uniform vec3 uMidColor;
  uniform vec3 uOuterColor;

  attribute float aRadius;
  attribute float aAngle;
  attribute float aScale;
  attribute float aPhase;
  attribute float aHeightBias;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // Differential Keplerian-like rotation: inner starlight orbits gracefully faster than outer spiral arms
    float angularVel = (0.16 + uAudioEnergy * 0.14) * (6.2 / max(2.5, aRadius));
    float theta = aAngle + uTime * angularVel;

    // Audio-reactive concentric stage ripple sweeping outward from the tree base
    float rippleWave = sin(aRadius * 1.45 - uTime * (2.6 + uAudioEnergy * 2.0));
    float liftY = aHeightBias + rippleWave * (0.06 + uAudioBass * 0.22);

    vec3 pos = vec3(
      cos(theta) * aRadius,
      liftY,
      sin(theta) * aRadius
    );

    float radNorm = clamp((aRadius - 4.4) / 9.2, 0.0, 1.0);
    vec3 col = mix(uInnerColor, uMidColor, smoothstep(0.0, 0.55, radNorm));
    col = mix(col, uOuterColor, smoothstep(0.45, 1.0, radNorm));

    float twinkle = 0.72 + 0.28 * sin(uTime * 2.4 + aPhase * 5.0);
    float rippleGlow = 0.85 + 0.35 * max(0.0, rippleWave) * (0.5 + uAudioBass * 1.2);
    vColor = col * (0.95 * twinkle * rippleGlow);

    float edgeFade = smoothstep(4.1, 5.2, aRadius) * smoothstep(13.8, 10.6, aRadius);
    vAlpha = edgeFade * (0.48 + 0.34 * twinkle);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    gl_PointSize = clamp((24.0 * aScale) * uPixelRatio * (1.0 / max(1.5, -mvPos.z)), 1.4, 16.0);
  }
`;

const galaxyFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = exp(-d * 7.0);
    float halo = smoothstep(0.5, 0.08, d) * 0.55;
    float alpha = (core + halo * 0.5) * vAlpha;
    if (alpha < 0.015) discard;

    gl_FragColor = vec4(vColor + vec3(0.22, 0.2, 0.24) * core, clamp(alpha, 0.0, 1.0));
  }
`;

// --- 2. 450 Rising Luminous Golden-Pink Stardust Embers ascending around the tree ---
const risingVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioEnergy;
  uniform float uProgress;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  attribute float aRadius;
  attribute float aAngle;
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aScale;
  attribute float aColorMix;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float span = 16.5;
    float riseSpeed = 0.65 + aSpeed * 0.95 + uAudioEnergy * 0.45;
    float h = mod(position.y + uTime * riseSpeed, span);
    float hNorm = h / span;

    // Spiral gently inward as embers ascend alongside the tree silhouette (expand outward in Chaos)
    float taper = mix(1.25, 1.0 - hNorm * 0.42, uProgress);
    float theta = aAngle + uTime * (0.28 + aSpeed * 0.22) + hNorm * 2.8;
    float r = aRadius * taper + sin(uTime * 1.4 + aPhase) * 0.35;

    vec3 pos = vec3(cos(theta) * r, h, sin(theta) * r);

    float fade = smoothstep(0.0, 0.12, hNorm) * smoothstep(1.0, 0.72, hNorm);
    float twinkle = 0.68 + 0.32 * sin(uTime * 3.2 + aPhase * 4.0);
    vColor = mix(uColorA, uColorB, aColorMix) * (1.15 + uAudioEnergy * 0.4);
    vAlpha = fade * twinkle * 0.85;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    gl_PointSize = clamp((30.0 * aScale) * uPixelRatio * (1.0 / max(1.5, -mvPos.z)), 1.8, 19.0);
  }
`;

const risingFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = exp(-d * 6.5);
    float halo = smoothstep(0.5, 0.06, d) * 0.52;
    float alpha = (core + halo) * vAlpha;
    if (alpha < 0.015) discard;

    gl_FragColor = vec4(vColor + vec3(0.3, 0.26, 0.28) * core, clamp(alpha, 0.0, 1.0));
  }
`;

interface SpiralGalaxyBaseProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _cInner = new THREE.Color();
const _cMid = new THREE.Color();
const _cOuter = new THREE.Color();
const _cRiseA = new THREE.Color();
const _cRiseB = new THREE.Color();

export const SpiralGalaxyBase: React.FC<SpiralGalaxyBaseProps> = ({ busRef, theme }) => {
  const galaxyMatRef = useRef<THREE.ShaderMaterial>(null);
  const risingMatRef = useRef<THREE.ShaderMaterial>(null);

  // Build 7,500-particle 5-arm logarithmic spiral galaxy ring
  const galaxyGeo = useMemo(() => {
    const count = 7500;
    const arms = 5;
    const positions = new Float32Array(count * 3);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const scales = new Float32Array(count);
    const phases = new Float32Array(count);
    const heights = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const arm = i % arms;
      const frac = Math.pow(Math.random(), 0.78);
      const radius = 4.45 + frac * 9.1;
      const spinTwist = radius * 0.44;
      const spread = (Math.random() - 0.5) * (0.42 + frac * 0.85);
      const angle = (arm / arms) * Math.PI * 2 + spinTwist + spread;

      radii[i] = radius;
      angles[i] = angle;
      scales[i] = 0.5 + Math.random() * 1.1;
      phases[i] = Math.random() * Math.PI * 2;
      heights[i] = 0.06 + Math.pow(Math.random(), 2.2) * 0.42;

      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = heights[i];
      positions[i * 3 + 2] = Math.sin(angle) * radius;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aHeightBias', new THREE.BufferAttribute(heights, 1));
    return geo;
  }, []);

  // Build 450 rising golden-pink stardust embers
  const risingGeo = useMemo(() => {
    const count = 450;
    const positions = new Float32Array(count * 3);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const scales = new Float32Array(count);
    const colorMix = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const r = 3.2 + Math.random() * 6.8;
      const ang = Math.random() * Math.PI * 2;
      positions[i * 3] = Math.cos(ang) * r;
      positions[i * 3 + 1] = Math.random() * 16.5;
      positions[i * 3 + 2] = Math.sin(ang) * r;

      radii[i] = r;
      angles[i] = ang;
      speeds[i] = Math.random();
      phases[i] = Math.random() * Math.PI * 2;
      scales[i] = 0.55 + Math.random() * 1.1;
      colorMix[i] = Math.random();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setAttribute('aColorMix', new THREE.BufferAttribute(colorMix, 1));
    return geo;
  }, []);

  const galaxyUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioBass: { value: 0 },
      uAudioEnergy: { value: 0 },
      uInnerColor: { value: new THREE.Color('#FFE4B5') },
      uMidColor: { value: new THREE.Color(theme.ribbon.primary) },
      uOuterColor: { value: new THREE.Color(theme.ribbon.secondary) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const risingUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uProgress: { value: 1 },
      uColorA: { value: new THREE.Color('#FDE68A') },
      uColorB: { value: new THREE.Color(theme.concert.lightstickPrimary) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      galaxyGeo.dispose();
      risingGeo.dispose();
    };
  }, [galaxyGeo, risingGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { audioBass, audioEnergy, progress } = busRef.current;
    const blend = 1 - Math.exp(-4.5 * delta);
    const dpr = gl.getPixelRatio();

    _cInner.set(theme.id === 'frozen' ? '#E0F7FF' : '#FFE4B5');
    _cMid.set(theme.ribbon.primary);
    _cOuter.set(theme.ribbon.secondary);

    if (galaxyMatRef.current) {
      const u = galaxyMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = dpr;
      u.uAudioBass.value = audioBass;
      u.uAudioEnergy.value = audioEnergy;
      u.uInnerColor.value.lerp(_cInner, blend);
      u.uMidColor.value.lerp(_cMid, blend);
      u.uOuterColor.value.lerp(_cOuter, blend);
    }

    _cRiseA.set(theme.id === 'frozen' ? '#BAE6FD' : '#FDE68A');
    _cRiseB.set(theme.concert.lightstickPrimary);

    if (risingMatRef.current) {
      const u = risingMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = dpr;
      u.uAudioEnergy.value = audioEnergy;
      u.uProgress.value = progress;
      u.uColorA.value.lerp(_cRiseA, blend);
      u.uColorB.value.lerp(_cRiseB, blend);
    }
  });

  const baseY = TREE_BASE_Y - 0.3;

  return (
    <group position={[0, baseY, 0]}>
      {/* 1. 7,500-Particle Swirling Logarithmic Spiral Galaxy Stage Ring */}
      <points geometry={galaxyGeo} frustumCulled={false} renderOrder={2}>
        <shaderMaterial
          ref={galaxyMatRef}
          vertexShader={galaxyVertexShader}
          fragmentShader={galaxyFragmentShader}
          uniforms={galaxyUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* 2. 450 Rising Luminous Golden-Pink Stardust Embers */}
      <points geometry={risingGeo} frustumCulled={false} renderOrder={2}>
        <shaderMaterial
          ref={risingMatRef}
          vertexShader={risingVertexShader}
          fragmentShader={risingFragmentShader}
          uniforms={risingUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
};
