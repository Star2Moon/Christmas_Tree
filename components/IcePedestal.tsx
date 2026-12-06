import React, { useMemo, useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_Y } from '../utils/geometry';

interface IcePedestalProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  isSoftwareGl: boolean;
}

/**
 * Organic radial satin-ice roughness map so planar reflections fade seamlessly into velvet darkness.
 */
const createIceRoughnessMap = (): THREE.CanvasTexture => {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const rad = ctx.createRadialGradient(size / 2, size / 2, 24, size / 2, size / 2, size * 0.5);
  rad.addColorStop(0, '#3C3C3C');
  rad.addColorStop(0.52, '#585858');
  rad.addColorStop(0.82, '#8F8F8F');
  rad.addColorStop(1, '#DCDCDC');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
};

// Whisper-Fine Rising Champagne-Pearl Micro-Embers around the mirror base
const emberVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioEnergy;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  attribute float aAngle;
  attribute float aRadius;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aScale;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float cycle = fract(uTime * aSpeed * 0.085 + aPhase);
    float y = cycle * 11.5;
    float swirl = aAngle + uTime * 0.14 + cycle * 1.1;
    float r = aRadius * (1.0 - cycle * 0.22) + sin(uTime * 0.6 + aPhase * 6.0) * 0.24;

    vec3 pos = vec3(cos(swirl) * r, y, sin(swirl) * r);

    float fadeIn = smoothstep(0.0, 0.16, cycle);
    float fadeOut = 1.0 - smoothstep(0.65, 1.0, cycle);
    float twinkle = 0.72 + 0.28 * sin(uTime * 2.2 + aPhase * 15.0);

    vColor = mix(uColorA, uColorB, fract(aPhase * 3.17)) * (0.95 + uAudioEnergy * 0.22);
    vAlpha = fadeIn * fadeOut * twinkle * 0.52;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aScale * uPixelRatio * (18.0 / max(5.0, -mvPos.z)), 1.5, 5.8);
  }
`;

const emberFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float glow = exp(-d * 9.5);
    gl_FragColor = vec4(vColor, glow * vAlpha);
  }
`;

const _eA = new THREE.Color();
const _eB = new THREE.Color();

/**
 * Ultra-Clean Seamless Dark-Pearl Mirror Ice Horizon:
 * - Zero busy mandala compasses or neon concentric rings
 * - Real-time MeshReflectorMaterial reflecting the couture tree, full moon, SuLong plushies & fireworks
 * - Single razor-thin whisper-soft champagne architectural halo ring + 140 delicate rising pearl embers
 */
export const IcePedestal: React.FC<IcePedestalProps> = ({ busRef, theme, isSoftwareGl }) => {
  const haloRingMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const emberMatRef = useRef<THREE.ShaderMaterial>(null);

  const roughnessMap = useMemo(() => createIceRoughnessMap(), []);

  const emberGeo = useMemo(() => {
    const count = 140;
    const positions = new Float32Array(count * 3);
    const angles = new Float32Array(count);
    const radii = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const scales = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      angles[i] = Math.random() * Math.PI * 2;
      radii[i] = 4.5 + Math.random() * 6.5;
      phases[i] = Math.random();
      speeds[i] = 0.55 + Math.random() * 0.7;
      scales[i] = 1.6 + Math.random() * 2.4;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    return geo;
  }, []);

  const emberUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uColorA: { value: new THREE.Color(theme.pedestal.ring) },
      uColorB: { value: new THREE.Color(theme.pedestal.secondaryRing) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      roughnessMap.dispose();
      emberGeo.dispose();
    };
  }, [roughnessMap, emberGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { audioBass, audioEnergy } = busRef.current;
    const blend = 1 - Math.exp(-4.0 * delta);

    if (haloRingMatRef.current) {
      haloRingMatRef.current.emissiveIntensity = 0.36 + audioEnergy * 0.25 + audioBass * 0.18;
    }

    if (emberMatRef.current) {
      const u = emberMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uAudioEnergy.value = audioEnergy;

      _eA.set(theme.pedestal.ring);
      _eB.set(theme.pedestal.secondaryRing);
      u.uColorA.value.lerp(_eA, blend);
      u.uColorB.value.lerp(_eB, blend);
    }
  });

  // Top mirror surface stays at TREE_BASE_Y - 0.34 so grounded gift boxes & SuLong plushies rest flush
  const mirrorY = TREE_BASE_Y - 0.34;

  return (
    <group position={[0, mirrorY, 0]}>
      {/* 1. Seamless Expansive Dark-Pearl Real-Time Mirror Ice Floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <circleGeometry args={[17.5, 84]} />
        {!isSoftwareGl ? (
          <MeshReflectorMaterial
            blur={[280, 120]}
            resolution={512}
            mixBlur={0.9}
            mixStrength={1.25}
            roughness={0.44}
            roughnessMap={roughnessMap}
            depthScale={0.5}
            minDepthThreshold={0.42}
            maxDepthThreshold={1.45}
            color={theme.pedestal.surface}
            metalness={0.58}
            mirror={0.62}
          />
        ) : (
          <meshPhysicalMaterial
            color={theme.pedestal.surface}
            roughness={0.22}
            metalness={0.52}
            clearcoat={0.85}
            clearcoatRoughness={0.16}
          />
        )}
      </mesh>

      {/* 2. Single Razor-Thin Whisper-Soft Champagne Architectural Halo Ring */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
        <torusGeometry args={[5.55, 0.022, 12, 128]} />
        <meshStandardMaterial
          ref={haloRingMatRef}
          color={theme.pedestal.ring}
          emissive={theme.pedestal.ring}
          emissiveIntensity={0.38}
          metalness={0.78}
          roughness={0.24}
          transparent
          opacity={0.72}
        />
      </mesh>

      {/* 3. Subtle Delicate Rising Champagne-Pearl Micro-Embers */}
      <points geometry={emberGeo} position={[0, 0.06, 0]} frustumCulled={false}>
        <shaderMaterial
          ref={emberMatRef}
          vertexShader={emberVertexShader}
          fragmentShader={emberFragmentShader}
          uniforms={emberUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
};
