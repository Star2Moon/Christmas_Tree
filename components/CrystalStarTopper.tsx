import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TopperStyle, TreeThemeConfig } from '../types';
import { TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

interface CrystalStarTopperProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  topperStyle?: TopperStyle;
  isSoftwareGl: boolean;
}

const flareVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const flareFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uPulse;
  uniform float uReveal;
  uniform vec3 uCoreColor;
  uniform vec3 uRayColor;
  uniform vec3 uHaloColor;

  varying vec2 vUv;

  void main() {
    if (uReveal <= 0.002) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);
    if (d > 1.0) discard;

    float shimmer = 0.92 + 0.08 * sin(uTime * 3.1) + uPulse * 0.24;

    // 1. Incandescent diamond core
    float core = exp(-d * 17.5) * 2.15;
    float innerGlow = exp(-d * 6.8) * 0.85;

    // 2. Razor-fine horizontal & vertical primary optical cross-flare needles
    float hRay = exp(-abs(p.y) * 52.0) * exp(-abs(p.x) * 3.15) * 1.42;
    float vRay = exp(-abs(p.x) * 52.0) * exp(-abs(p.y) * 2.85) * 1.52;

    // 3. Delicate shorter 45-degree secondary diamond star spikes
    vec2 rot45 = vec2(p.x + p.y, p.y - p.x) * 0.70710678;
    float diagA = exp(-abs(rot45.y) * 62.0) * exp(-abs(rot45.x) * 7.2) * 0.56;
    float diagB = exp(-abs(rot45.x) * 62.0) * exp(-abs(rot45.y) * 7.2) * 0.56;

    // 4. Silky warm-gold atmospheric corona
    float corona = exp(-d * 3.4) * smoothstep(1.0, 0.15, d) * 0.36;

    float rays = (hRay + vRay + diagA + diagB) * shimmer;
    float edgeFade = smoothstep(1.0, 0.52, d);

    vec3 col = uCoreColor * (core * shimmer)
             + uRayColor * (innerGlow * shimmer + rays)
             + uHaloColor * (corona * shimmer);

    float alpha = clamp((core + innerGlow + rays + corona) * edgeFade * uReveal, 0.0, 1.0);
    if (alpha < 0.008) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const apexMotesVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uPulse;
  uniform float uReveal;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  attribute float aAngle;
  attribute float aRadius;
  attribute float aHeight;
  attribute float aPhase;
  attribute float aScale;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float ang = aAngle + uTime * (0.45 + fract(aPhase * 2.7) * 0.35);
    float r = aRadius * (1.0 + sin(uTime * 1.5 + aPhase * 6.0) * 0.14);
    float y = aHeight + sin(uTime * 1.8 + aPhase * 5.0) * 0.08;

    vec3 pos = vec3(cos(ang) * r, y, sin(ang) * r);
    float twinkle = 0.5 + 0.5 * sin(uTime * 3.2 + aPhase * 12.0);
    float glint = pow(twinkle, 2.6);

    vColor = mix(uColorA, uColorB, fract(aPhase * 4.3)) * (1.05 + glint * 0.65 + uPulse * 0.35);
    vAlpha = (0.38 + 0.58 * glint) * uReveal;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aScale * uPixelRatio * (16.0 / max(2.2, -mvPos.z)), 1.2, 5.2) * step(0.01, uReveal);
  }
`;

const apexMotesFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.008) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float core = exp(-d * 10.5);
    gl_FragColor = vec4(vColor, core * vAlpha);
  }
`;

const _cCore = new THREE.Color();
const _cRay = new THREE.Color();
const _cHalo = new THREE.Color();
const _tmpQuat = new THREE.Quaternion();

/**
 * Radiant Warm-White Optical Cross-Flare Star Topper:
 * Ignites dramatically right as the opening spiral comet arrives at the summit!
 */
export const CrystalStarTopper: React.FC<CrystalStarTopperProps> = ({ busRef, theme }) => {
  const groupRef = useRef<THREE.Group>(null);
  const flareMeshRef = useRef<THREE.Mesh>(null);
  const flareMatRef = useRef<THREE.ShaderMaterial>(null);
  const motesMatRef = useRef<THREE.ShaderMaterial>(null);
  const pointLightRef = useRef<THREE.PointLight>(null);

  const flareUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uReveal: { value: 0 },
      uCoreColor: { value: new THREE.Color(theme.star.core) },
      uRayColor: { value: new THREE.Color(theme.star.crystal) },
      uHaloColor: { value: new THREE.Color(theme.star.halo) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const motesGeo = useMemo(() => {
    const count = 52;
    const positions = new Float32Array(count * 3);
    const angles = new Float32Array(count);
    const radii = new Float32Array(count);
    const heights = new Float32Array(count);
    const phases = new Float32Array(count);
    const scales = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      angles[i] = Math.random() * Math.PI * 2;
      radii[i] = 0.16 + Math.pow(Math.random(), 0.8) * 0.92;
      heights[i] = (Math.random() - 0.5) * 0.95;
      phases[i] = Math.random();
      scales[i] = 1.0 + Math.random() * 1.9;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geo.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    return geo;
  }, []);

  const motesUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uPulse: { value: 0 },
      uReveal: { value: 0 },
      uColorA: { value: new THREE.Color(theme.star.core) },
      uColorB: { value: new THREE.Color(theme.star.halo) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      motesGeo.dispose();
    };
  }, [motesGeo]);

  const apexY = TREE_BASE_Y + TREE_HEIGHT + 0.34;

  useFrame(({ clock, camera, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { growthProgress, progress, audioHigh, audioBass, audioEnergy } = busRef.current;
    const eased = 1 - Math.pow(1 - progress, 3);
    const blend = 1 - Math.exp(-4.5 * delta);

    // Star ignites right as the ascending spiral comet reaches the summit (growthProgress 0.85 -> 0.99)
    const starReveal = THREE.MathUtils.smoothstep(growthProgress, 0.85, 0.99);
    const ignitionBloom =
      growthProgress < 0.999
        ? Math.exp(-Math.pow((growthProgress - 0.94) * 22.0, 2.0)) * 0.95
        : 0;

    const pulse = Math.min(1.4, audioHigh * 0.7 + audioBass * 0.45 + audioEnergy * 0.35 + ignitionBloom);

    if (groupRef.current) {
      const y = THREE.MathUtils.lerp(apexY + 2.8, apexY, eased) + Math.sin(t * 1.4) * 0.04;
      groupRef.current.position.set(0, y, 0);
      const scale =
        (0.72 + 0.28 * eased) *
        (0.45 + 0.55 * starReveal) *
        (1.0 + pulse * 0.16 + ignitionBloom * 0.22);
      groupRef.current.scale.setScalar(scale);
    }

    if (flareMeshRef.current && flareMeshRef.current.parent) {
      flareMeshRef.current.quaternion.copy(camera.quaternion);
      const parentWorldQuat = flareMeshRef.current.parent.getWorldQuaternion(_tmpQuat);
      flareMeshRef.current.quaternion.premultiply(parentWorldQuat.invert());
    }

    _cCore.set(theme.star.core);
    _cRay.set(theme.star.crystal);
    _cHalo.set(theme.star.halo);

    if (flareMatRef.current) {
      const u = flareMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPulse.value = pulse;
      u.uReveal.value = starReveal;
      u.uCoreColor.value.lerp(_cCore, blend);
      u.uRayColor.value.lerp(_cRay, blend);
      u.uHaloColor.value.lerp(_cHalo, blend);
    }

    if (motesMatRef.current) {
      const u = motesMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uPulse.value = pulse;
      u.uReveal.value = starReveal;
      u.uColorA.value.lerp(_cCore, blend);
      u.uColorB.value.lerp(_cHalo, blend);
    }

    if (pointLightRef.current) {
      pointLightRef.current.intensity = (2.4 + pulse * 1.8) * starReveal;
    }
  });

  return (
    <group ref={groupRef} position={[0, apexY, 0]}>
      <mesh ref={flareMeshRef} renderOrder={6}>
        <planeGeometry args={[3.4, 3.4]} />
        <shaderMaterial
          ref={flareMatRef}
          vertexShader={flareVertexShader}
          fragmentShader={flareFragmentShader}
          uniforms={flareUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      <points geometry={motesGeo} frustumCulled={false} renderOrder={5}>
        <shaderMaterial
          ref={motesMatRef}
          vertexShader={apexMotesVertexShader}
          fragmentShader={apexMotesFragmentShader}
          uniforms={motesUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      <pointLight ref={pointLightRef} color={theme.star.halo} intensity={0} distance={10} decay={2} />
    </group>
  );
};
