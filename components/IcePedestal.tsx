import React, { useMemo, useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_Y } from '../utils/geometry';

interface IcePedestalProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  isSoftwareGl: boolean;
}

// 30,000-Particle Champagne-Gold Concentric Ripple Galaxy Floor Shader
const rippleVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uProgress;
  uniform float uAudioBass;
  uniform float uAudioEnergy;
  uniform vec3 uColorGold;
  uniform vec3 uColorAmber;
  uniform vec3 uColorIvory;

  attribute float aRadius;
  attribute float aAngle;
  attribute float aScale;
  attribute float aPhase;
  attribute float aKind; // 0 = concentric ripple ring, 1 = spiral galaxy arm, 2 = ambient dust

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSpark;

  void main() {
    // Gentle counter-clockwise galaxy rotation (inner rings drift slightly faster than outer sea)
    float angularVel = mix(0.055, 0.016, clamp(aRadius / 26.0, 0.0, 1.0));
    float angle = aAngle + uTime * angularVel;

    // Subtle animated outward concentric water-ripple wave along the floor
    float wavePhase = aRadius * 2.15 - uTime * (0.95 + uAudioEnergy * 0.45);
    float rippleWave = 0.5 + 0.5 * sin(wavePhase);
    float waveLift = (sin(wavePhase) * 0.045 + uAudioBass * 0.05 * rippleWave) * smoothstep(26.0, 2.0, aRadius);

    // Gently expand & drift slightly when tree morphs into nebula
    float spread = mix(1.16, 1.0, uProgress);
    float r = aRadius * spread;

    vec3 pos = vec3(cos(angle) * r, position.y + waveLift, sin(angle) * r);

    // Distance-based smooth falloff so the golden sea dissolves seamlessly into pitch obsidian (zero hard rim)
    float innerFade = smoothstep(0.35, 1.85, aRadius);
    float outerFade = 1.0 - smoothstep(10.5, 26.5, aRadius);
    float radialDensity = innerFade * outerFade;

    // Fine champagne scintillation
    float twinkleRaw = sin(uTime * (1.2 + fract(aPhase * 3.7) * 1.4) + aPhase * 6.2831);
    float glint = pow(max(0.0, twinkleRaw), 4.0);
    float twinkle = 0.62 + 0.38 * (0.5 + 0.5 * twinkleRaw);

    float isRing = 1.0 - step(0.5, aKind);
    float isArm = step(0.5, aKind) * (1.0 - step(1.5, aKind));

    // Warm ivory near tree center -> champagne gold in mid ripples -> deeper antique rose-amber outward
    float radialTint = clamp((aRadius - 2.0) / 18.0, 0.0, 1.0);
    vec3 col = mix(uColorGold, uColorAmber, radialTint * 0.72);
    col = mix(col, uColorIvory, glint * 0.62 + (1.0 - smoothstep(1.0, 6.2, aRadius)) * 0.32);

    float waveBright = 0.78 + rippleWave * (0.34 + isRing * 0.24) + glint * 0.48 + uAudioBass * 0.22;
    vColor = col * waveBright;

    float kindAlpha = isRing * 0.72 + isArm * 0.58 + (1.0 - isRing - isArm) * 0.34;
    vAlpha = radialDensity * kindAlpha * twinkle * mix(0.68, 1.0, uProgress);
    vSpark = glint * (0.4 + isRing * 0.6);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float ptSize = aScale * (1.0 + glint * 0.28 + rippleWave * 0.14) * uPixelRatio * (14.5 / max(2.2, -mvPos.z));
    gl_PointSize = clamp(ptSize, 0.95, 5.4);
  }
`;

const rippleFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSpark;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = exp(-d * 10.5);
    float soft = smoothstep(0.5, 0.08, d) * 0.36;
    float alpha = (core + soft) * vAlpha;
    if (alpha < 0.008) discard;

    vec3 col = vColor + vec3(0.24, 0.2, 0.14) * (core * vSpark);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

// Soft Additive Ambient Warm Pool directly under the tree base (no sharp edge)
const baseGlowVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const baseGlowFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float glow = exp(-d * d * 4.4) * smoothstep(1.0, 0.2, d);
    gl_FragColor = vec4(uColor, glow * uIntensity);
  }
`;

// Whisper-Fine Rising Champagne-Gold Micro-Embers around the tree silhouette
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
    float cycle = fract(uTime * aSpeed * 0.075 + aPhase);
    float y = cycle * 12.2;
    float swirl = aAngle + uTime * 0.12 + cycle * 0.95;
    float r = aRadius * (1.0 - cycle * 0.28) + sin(uTime * 0.55 + aPhase * 6.0) * 0.22;

    vec3 pos = vec3(cos(swirl) * r, y, sin(swirl) * r);

    float fadeIn = smoothstep(0.0, 0.18, cycle);
    float fadeOut = 1.0 - smoothstep(0.66, 1.0, cycle);
    float twinkle = 0.68 + 0.32 * sin(uTime * 2.1 + aPhase * 15.0);

    vColor = mix(uColorA, uColorB, fract(aPhase * 3.17)) * (0.95 + uAudioEnergy * 0.24);
    vAlpha = fadeIn * fadeOut * twinkle * 0.44;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aScale * uPixelRatio * (15.0 / max(5.0, -mvPos.z)), 1.1, 4.4);
  }
`;

const emberFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float glow = exp(-d * 10.2);
    gl_FragColor = vec4(vColor, glow * vAlpha);
  }
`;

const _cGold = new THREE.Color();
const _cAmber = new THREE.Color();
const _cIvory = new THREE.Color();
const _cGlow = new THREE.Color();

/**
 * Expansive 30,000-Particle Champagne-Gold Concentric Ripple Galaxy Floor:
 * - 17 concentric shimmering stardust ripple rings radiating outward from the tree base
 * - 3 sweeping golden spiral galaxy arms woven smoothly across the floor
 * - Organic radial champagne dust sea dissolving seamlessly into pitch obsidian (zero hard rim)
 * - Whisper-soft warm ambient pool + 120 rising diamond dust motes
 */
export const IcePedestal: React.FC<IcePedestalProps> = ({ busRef, theme, isSoftwareGl }) => {
  const rippleMatRef = useRef<THREE.ShaderMaterial>(null);
  const glowMatRef = useRef<THREE.ShaderMaterial>(null);
  const emberMatRef = useRef<THREE.ShaderMaterial>(null);

  const rippleGeo = useMemo(() => {
    const count = isSoftwareGl ? 14000 : 30000;
    const positions = new Float32Array(count * 3);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const scales = new Float32Array(count);
    const phases = new Float32Array(count);
    const kinds = new Float32Array(count);

    const ringCount = Math.floor(count * 0.56);
    const armCount = Math.floor(count * 0.26);
    const armEnd = ringCount + armCount;
    const NUM_RINGS = 17;

    for (let i = 0; i < count; i++) {
      let r: number;
      let angle: number;
      let yJitter: number;
      let scale: number;
      let kind: number;

      if (i < ringCount) {
        // 1. Concentric Ripple Rings (denser crisp rings near center, wider gentle spacing outward)
        const ringIdx = Math.floor(Math.pow(Math.random(), 0.78) * NUM_RINGS);
        const ringT = ringIdx / (NUM_RINGS - 1);
        const ringCenterR = 1.65 + Math.pow(ringT, 1.18) * 22.8;
        // Organic band thickness so each ripple ring looks like delicate floating gold dust
        const bandSpread = (0.14 + ringT * 0.34) * (Math.random() + Math.random() - 1.0);
        r = Math.max(0.8, ringCenterR + bandSpread);
        angle = Math.random() * Math.PI * 2;
        yJitter = (Math.random() - 0.5) * 0.08;
        scale = 0.78 + Math.random() * 1.15;
        kind = 0;
      } else if (i < armEnd) {
        // 2. Three Sweeping Spiral Galaxy Dust Arms
        const arm = i % 3;
        const t = Math.pow(Math.random(), 0.84);
        r = 1.2 + t * 24.5;
        const spiralTwist = t * Math.PI * 3.1;
        const armWidth = (0.28 + t * 0.85) * (Math.random() + Math.random() - 1.0);
        angle = (arm * Math.PI * 2) / 3 + spiralTwist + armWidth;
        yJitter = (Math.random() - 0.5) * 0.12;
        scale = 0.72 + Math.random() * 1.28;
        kind = 1;
      } else {
        // 3. Ambient Champagne Star-Sea Dust Fill
        const t = Math.pow(Math.random(), 0.72);
        r = 0.7 + t * 26.2;
        angle = Math.random() * Math.PI * 2;
        yJitter = (Math.random() - 0.5) * 0.16;
        scale = 0.55 + Math.random() * 0.95;
        kind = 2;
      }

      positions[i * 3] = Math.cos(angle) * r;
      positions[i * 3 + 1] = yJitter;
      positions[i * 3 + 2] = Math.sin(angle) * r;

      radii[i] = r;
      angles[i] = angle;
      scales[i] = scale;
      phases[i] = Math.random();
      kinds[i] = kind;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    return geo;
  }, [isSoftwareGl]);

  const emberGeo = useMemo(() => {
    const count = 120;
    const positions = new Float32Array(count * 3);
    const angles = new Float32Array(count);
    const radii = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const scales = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      angles[i] = Math.random() * Math.PI * 2;
      radii[i] = 4.2 + Math.random() * 7.2;
      phases[i] = Math.random();
      speeds[i] = 0.45 + Math.random() * 0.65;
      scales[i] = 1.4 + Math.random() * 2.1;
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

  const rippleUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uProgress: { value: 1 },
      uAudioBass: { value: 0 },
      uAudioEnergy: { value: 0 },
      uColorGold: { value: new THREE.Color(theme.pedestal.ring) },
      uColorAmber: { value: new THREE.Color(theme.pedestal.secondaryRing) },
      uColorIvory: { value: new THREE.Color(theme.star.core) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const glowUniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(theme.pedestal.glow) },
      uIntensity: { value: 0.14 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const emberUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uColorA: { value: new THREE.Color(theme.pedestal.ring) },
      uColorB: { value: new THREE.Color(theme.foliage.frost) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      rippleGeo.dispose();
      emberGeo.dispose();
    };
  }, [rippleGeo, emberGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { progress, audioBass, audioEnergy } = busRef.current;
    const blend = 1 - Math.exp(-4.0 * delta);

    _cGold.set(theme.pedestal.ring);
    _cAmber.set(theme.pedestal.secondaryRing);
    _cIvory.set(theme.star.core);
    _cGlow.set(theme.pedestal.glow);

    if (rippleMatRef.current) {
      const u = rippleMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uProgress.value = progress;
      u.uAudioBass.value = audioBass;
      u.uAudioEnergy.value = audioEnergy;
      u.uColorGold.value.lerp(_cGold, blend);
      u.uColorAmber.value.lerp(_cAmber, blend);
      u.uColorIvory.value.lerp(_cIvory, blend);
    }

    if (glowMatRef.current) {
      glowMatRef.current.uniforms.uColor.value.lerp(_cGlow, blend);
      glowMatRef.current.uniforms.uIntensity.value = (0.12 + audioBass * 0.05) * (0.55 + 0.45 * progress);
    }

    if (emberMatRef.current) {
      const u = emberMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uAudioEnergy.value = audioEnergy;
      u.uColorA.value.lerp(_cGold, blend);
      u.uColorB.value.lerp(_cIvory, blend);
    }
  });

  const floorY = TREE_BASE_Y - 0.16;

  return (
    <group position={[0, floorY, 0]}>
      {/* 1. 30,000-Particle Champagne-Gold Concentric Ripple Galaxy Sea */}
      <points geometry={rippleGeo} frustumCulled={false}>
        <shaderMaterial
          ref={rippleMatRef}
          vertexShader={rippleVertexShader}
          fragmentShader={rippleFragmentShader}
          uniforms={rippleUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* 2. Whisper-Soft Additive Warm Golden Pool beneath tree base */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[15.5, 15.5]} />
        <shaderMaterial
          ref={glowMatRef}
          vertexShader={baseGlowVertexShader}
          fragmentShader={baseGlowFragmentShader}
          uniforms={glowUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* 3. Subtle Rising Champagne-Pearl Micro-Embers */}
      <points geometry={emberGeo} position={[0, 0.08, 0]} frustumCulled={false}>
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
