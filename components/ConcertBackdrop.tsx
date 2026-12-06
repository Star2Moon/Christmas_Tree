import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_Y } from '../utils/geometry';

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
  uniform vec3 uCloudTint;
  uniform vec3 uMoonTint;
  uniform vec3 uMoonGlow;

  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.04 + vec2(13.4, 7.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, -0.25, 1.0);

    // 1. Silky French Cream Winter-Night twilight gradient
    vec3 col = mix(uHorizon, uMid, smoothstep(-0.08, 0.34, h));
    col = mix(col, uZenith, smoothstep(0.28, 0.88, h));

    float azimuth = atan(dir.z, dir.x);
    vec2 skyUv = vec2(azimuth * 1.08, dir.y * 3.1);

    // 2. Rule-of-thirds Luminous Haloed Full Winter Moon in upper-right distance
    vec3 moonDir = normalize(vec3(0.42, 0.31, -0.85));
    float cosAng = clamp(dot(dir, moonDir), -1.0, 1.0);
    float moonAngle = acos(cosAng);

    // Soft atmospheric moonlight corona illuminating surrounding winter mist
    float wideCorona = exp(-moonAngle * 2.3) * 0.19;
    float midHalo = exp(-moonAngle * 7.8) * 0.38;
    col += mix(uCloudTint, uMoonGlow, 0.65) * wideCorona;
    col += uMoonGlow * midHalo;

    // Pearl-cream full moon disc with delicate organic lunar shading
    float moonDisc = smoothstep(0.052, 0.044, moonAngle);
    if (moonDisc > 0.001) {
      vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
      vec3 moonUp = cross(moonDir, moonRight);
      vec2 moonUv = vec2(dot(dir - moonDir, moonRight), dot(dir - moonDir, moonUp)) * 18.0;
      float maria = fbm(moonUv * 1.45 + vec2(3.1, 1.7));
      float limb = smoothstep(0.052, 0.014, moonAngle);
      vec3 lunarCol = mix(uMoonGlow * 0.92, uMoonTint * 1.18, 0.55 + 0.35 * limb - maria * 0.22);
      col = mix(col, lunarCol, moonDisc * 0.94);
    }

    // 3. Gossamer French rose-cream drifting twilight mist clouds (lit gently by moonlight)
    float cloudBand = smoothstep(-0.03, 0.16, h) * smoothstep(0.62, 0.18, h);
    float c1 = fbm(skyUv * vec2(1.0, 1.4) + vec2(uTime * 0.011, 0.0));
    float c2 = fbm(skyUv * vec2(1.8, 2.2) - vec2(uTime * 0.008, 0.5));
    float clouds = smoothstep(0.43, 0.85, c1 * 0.62 + c2 * 0.38) * cloudBand;
    float moonLit = 0.45 + 0.55 * exp(-moonAngle * 1.6);
    vec3 cloudCol = mix(uCloudTint * 0.55, uMoonGlow * 0.82, moonLit * 0.55);
    col = mix(col, cloudCol * (0.85 + uAudioEnergy * 0.12), clouds * 0.28);

    // 4. Whisper-fine sparse stars in upper velvet twilight
    float starMask = smoothstep(0.18, 0.58, h) * (1.0 - smoothstep(0.18, 0.04, moonAngle));
    vec2 starGrid = vec2(azimuth * 48.0, asin(clamp(dir.y, -1.0, 1.0)) * 48.0);
    vec2 starCell = floor(starGrid);
    vec2 cellUv = fract(starGrid) - 0.5;
    float rnd = hash(starCell);
    if (rnd > 0.972) {
      vec2 jitter = vec2(hash(starCell + 1.7) - 0.5, hash(starCell + 5.3) - 0.5) * 0.42;
      float d = length(cellUv - jitter);
      float pinpoint = smoothstep(0.1, 0.02, d);
      float twinkle = 0.78 + 0.22 * sin(uTime * (0.65 + rnd * 0.85) + rnd * 40.0);
      col += uMoonTint * pinpoint * twinkle * starMask * 0.44;
    }

    // 5. Silky warm cream-rose horizon mist blending seamlessly with dark-pearl mirror floor
    float horizonMist = exp(-abs(h - 0.008) * 9.5) * (0.16 + uAudioEnergy * 0.06);
    col += mix(uCloudTint, uMoonGlow, 0.5) * horizonMist;

    // 6. Subtle 35mm optical film micro-dithering (zero banding in dark velvet gradients)
    float grain = (hash(gl_FragCoord.xy + fract(uTime * 13.0) * 127.0) - 0.5) * 0.011;
    col += vec3(grain);

    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  }
`;

// Dreamy 50mm f/1.4 Floating Cinema Bokeh Orbs Shader
const bokehVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioEnergy;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;

  attribute float aPhase;
  attribute float aSize;
  attribute float aSlot;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    pos.y += sin(uTime * 0.22 + aPhase) * 1.1;
    pos.x += cos(uTime * 0.16 + aPhase * 1.3) * 0.85;

    vec3 col = aSlot < 0.5 ? uColorA : (aSlot < 1.5 ? uColorB : uColorC);
    float breath = 0.7 + 0.3 * sin(uTime * 0.55 + aPhase * 2.1);
    vColor = col * (0.78 + uAudioEnergy * 0.16);
    vAlpha = (0.095 + 0.075 * breath);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    // Large, ultra-creamy out-of-focus 50mm lens bokeh discs
    gl_PointSize = clamp(aSize * uPixelRatio * (34.0 / max(12.0, -mvPos.z)), 18.0, 92.0);
  }
`;

const bokehFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Authentic 50mm f/1.4 optical bokeh: creamy soft fill + whisper-soft refractive ring
    float fill = smoothstep(0.5, 0.28, d) * 0.62;
    float rim = smoothstep(0.28, 0.42, d) * smoothstep(0.5, 0.42, d) * 0.28;
    float centerSoft = exp(-d * 3.8) * 0.28;

    float alpha = (fill + rim + centerSoft) * vAlpha;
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
const _tCloud = new THREE.Color();
const _tMoonTint = new THREE.Color();
const _tMoonGlow = new THREE.Color();
const _bA = new THREE.Color();
const _bB = new THREE.Color();
const _bC = new THREE.Color();

/**
 * French Cream Winter-Night Editorial Atelier Backdrop:
 * 1. Velvety rose-cream twilight dome with rule-of-thirds haloed full winter moon & 35mm dithering
 * 2. 68 deep-background 50mm f/1.4 dreamy cinema bokeh orbs drifting gently in space
 * 3. Seamless misty horizon floor merging smoothly with the dark-pearl ice mirror
 */
export const ConcertBackdrop: React.FC<ConcertBackdropProps> = ({ busRef, theme }) => {
  const skyMatRef = useRef<THREE.ShaderMaterial>(null);
  const bokehMatRef = useRef<THREE.ShaderMaterial>(null);

  const skyUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAudioEnergy: { value: 0 },
      uZenith: { value: new THREE.Color(theme.sky.zenith) },
      uMid: { value: new THREE.Color(theme.sky.mid) },
      uHorizon: { value: new THREE.Color(theme.sky.horizon) },
      uCloudTint: { value: new THREE.Color(theme.sky.cloudTint) },
      uMoonTint: { value: new THREE.Color(theme.star.core) },
      uMoonGlow: { value: new THREE.Color(theme.sky.auroraSecondary) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // 68 deep-space dreamy 50mm bokeh orbs encircling the distant background
  const bokehGeo = useMemo(() => {
    const count = 68;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const slots = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
      const dist = 28 + Math.random() * 28;
      const y = -1.5 + Math.pow(Math.random(), 0.85) * 24;

      positions[i * 3] = Math.cos(angle) * dist;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * dist;

      phases[i] = Math.random() * Math.PI * 2;
      sizes[i] = 28 + Math.random() * 44;
      slots[i] = i % 3;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aSlot', new THREE.BufferAttribute(slots, 1));
    return geo;
  }, []);

  const bokehUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uColorA: { value: new THREE.Color(theme.concert.lightstickPrimary) },
      uColorB: { value: new THREE.Color(theme.concert.lightstickSecondary) },
      uColorC: { value: new THREE.Color(theme.concert.lightstickAccent) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      bokehGeo.dispose();
    };
  }, [bokehGeo]);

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
      _tCloud.set(theme.sky.cloudTint);
      _tMoonTint.set(theme.star.core);
      _tMoonGlow.set(theme.sky.auroraSecondary);

      u.uZenith.value.lerp(_tZenith, blend);
      u.uMid.value.lerp(_tMid, blend);
      u.uHorizon.value.lerp(_tHorizon, blend);
      u.uCloudTint.value.lerp(_tCloud, blend);
      u.uMoonTint.value.lerp(_tMoonTint, blend);
      u.uMoonGlow.value.lerp(_tMoonGlow, blend);
    }

    if (bokehMatRef.current) {
      const u = bokehMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uAudioEnergy.value = busRef.current.audioEnergy;

      _bA.set(theme.concert.lightstickPrimary);
      _bB.set(theme.concert.lightstickSecondary);
      _bC.set(theme.concert.lightstickAccent);
      u.uColorA.value.lerp(_bA, blend);
      u.uColorB.value.lerp(_bB, blend);
      u.uColorC.value.lerp(_bC, blend);
    }
  });

  return (
    <group>
      {/* 1. Full-Panorama French Cream Moonlight & Misty Twilight Dome */}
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

      {/* 2. Dreamy 50mm f/1.4 Floating Cinema Bokeh Orbs in Deep Background */}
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

      {/* 3. Seamless Velvet Horizon Plane dissolving beyond the ice mirror */}
      <mesh position={[0, TREE_BASE_Y - 0.56, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[84, 64]} />
        <meshStandardMaterial
          color={theme.sky.skylineColor}
          roughness={0.85}
          metalness={0.12}
        />
      </mesh>
    </group>
  );
};
