import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeParticle, TreeThemeConfig } from '../types';

const vertexShader = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioEnergy;
  uniform float uAudioBass;
  uniform vec3 uColorDeep;
  uniform vec3 uColorMid;
  uniform vec3 uColorFrost;
  uniform vec3 uColorSparkle;
  uniform vec3 uColorGold;

  attribute vec3 aTargetPos;
  attribute float aSpeed;
  attribute float aScale;
  attribute float aPhase;
  attribute float aColorIdx;
  attribute float aTier;

  varying vec3 vColor;
  varying float vSparkle;
  varying float vAlpha;

  float easeOutCubic(float x) {
    return 1.0 - pow(1.0 - x, 3.0);
  }

  void main() {
    float isGarland = step(3.5, aColorIdx);
    float isSparkle = step(2.5, aColorIdx) * (1.0 - isGarland);

    vec3 baseCol = uColorDeep;
    if (isGarland > 0.5) {
      baseCol = mix(uColorGold, uColorFrost, 0.28 + 0.22 * sin(aTier * 14.0 - uTime * 1.8));
    } else if (aColorIdx > 2.5) {
      baseCol = uColorSparkle;
    } else if (aColorIdx > 1.5) {
      baseCol = uColorFrost;
    } else if (aColorIdx > 0.5) {
      baseCol = uColorMid;
    }

    // Per-particle staggered arrival & release
    float staggered = clamp((uProgress - (1.0 - aSpeed * 0.6) * 0.24) / 0.76, 0.0, 1.0);
    float eased = easeOutCubic(staggered);

    // Sweeping cosmic vortex swirl while morphing between galaxy and tree
    vec3 mixedPos = mix(position, aTargetPos, eased);
    float swirlAmt = sin(eased * 3.14159265) * 2.4;
    float swirlAngle = swirlAmt * (0.62 + aSpeed * 0.38);
    float c = cos(swirlAngle);
    float s = sin(swirlAngle);
    mixedPos.xz = mat2(c, -s, s, c) * mixedPos.xz;

    // Gentle living concert breeze + subtle bass radial breath
    float bassPulse = 1.0 + uAudioBass * (0.025 + isGarland * 0.025) * eased;
    mixedPos.xz *= bassPulse;
    float breeze = sin(uTime * 1.25 + aPhase + mixedPos.y * 0.45) * 0.05;
    float drift = sin(uTime * 0.62 + aPhase) * 0.26 * (1.0 - eased);
    mixedPos.x += breeze * eased + drift;
    mixedPos.z += cos(uTime * 1.05 + aPhase) * 0.045 * eased;

    // Rising musical encore luminescence wave sweeping gracefully from tree base to star apex
    float encoreWave = exp(-pow(fract(aTier - uTime * (0.26 + uAudioEnergy * 0.16)) - 0.5, 2.0) * 34.0);
    float waveBoost = encoreWave * (0.34 + uAudioEnergy * 0.52 + uAudioBass * 0.35);

    // Luminous twinkling bokeh rhythm
    float twinkle = 0.72 + 0.28 * sin(uTime * (1.1 + aSpeed * 0.95) + aPhase * 3.2);
    vSparkle = max(isSparkle, isGarland * 0.85) * twinkle;

    // Radiant yet refined luminance (garlands & wave catch gentle bloom; inner needles stay silky)
    float brightness = 0.78 + isGarland * 0.42 + isSparkle * twinkle * 0.28 + waveBoost;
    vColor = baseCol * brightness + uColorGold * (waveBoost * 0.22);

    vAlpha = mix(0.58, 0.86, eased) * (0.76 + 0.24 * twinkle) * (0.74 + isGarland * 0.26);

    vec4 mvPosition = modelViewMatrix * vec4(mixedPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float sizeBase = mix(12.5, 19.5, max(isSparkle, isGarland)) * aScale * (1.0 + waveBoost * 0.24);
    gl_PointSize = clamp(sizeBase * uPixelRatio * (1.0 / max(1.1, -mvPosition.z)), 1.3, 19.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vSparkle;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float dist = length(uv);
    if (dist > 0.5) discard;

    // Silky glowing stardust core + soft bokeh halo
    float core = exp(-dist * 7.2);
    float halo = smoothstep(0.5, 0.08, dist) * 0.62;
    float baseShape = core + halo * 0.58;

    // Delicate 4-point star glint strictly on outer sparkles & golden garlands
    float starCross = exp(-abs(uv.x) * 20.0) * exp(-abs(uv.y) * 5.2)
                    + exp(-abs(uv.y) * 20.0) * exp(-abs(uv.x) * 5.2);

    float shape = mix(baseShape, max(baseShape, starCross * 0.48), vSparkle);
    float alpha = clamp(shape * vAlpha, 0.0, 1.0);
    if (alpha < 0.015) discard;

    vec3 finalCol = vColor + vec3(0.28, 0.26, 0.3) * (core * (0.2 + vSparkle * 0.34));
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

interface FoliageProps {
  data: TreeParticle[];
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _targetDeep = new THREE.Color();
const _targetMid = new THREE.Color();
const _targetFrost = new THREE.Color();
const _targetSparkle = new THREE.Color();
const _targetGold = new THREE.Color();

export const Foliage: React.FC<FoliageProps> = ({ data, busRef, theme }) => {
  const shaderRef = useRef<THREE.ShaderMaterial>(null);

  const uniforms = useMemo(
    () => ({
      uProgress: { value: 1 },
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uAudioBass: { value: 0 },
      uColorDeep: { value: new THREE.Color(theme.foliage.deep) },
      uColorMid: { value: new THREE.Color(theme.foliage.mid) },
      uColorFrost: { value: new THREE.Color(theme.foliage.frost) },
      uColorSparkle: { value: new THREE.Color(theme.foliage.sparkle) },
      uColorGold: { value: new THREE.Color('#FDE68A') },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const count = data.length;
    const positions = new Float32Array(count * 3);
    const targetPositions = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const scales = new Float32Array(count);
    const phases = new Float32Array(count);
    const colorIdxs = new Float32Array(count);
    const tiers = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const p = data[i];
      positions[i * 3] = p.chaosPos.x;
      positions[i * 3 + 1] = p.chaosPos.y;
      positions[i * 3 + 2] = p.chaosPos.z;

      targetPositions[i * 3] = p.targetPos.x;
      targetPositions[i * 3 + 1] = p.targetPos.y;
      targetPositions[i * 3 + 2] = p.targetPos.z;

      speeds[i] = p.speed;
      scales[i] = p.scale;
      phases[i] = p.phase;
      colorIdxs[i] = p.colorIndex;
      tiers[i] = p.tierFactor;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aTargetPos', new THREE.BufferAttribute(targetPositions, 3));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aColorIdx', new THREE.BufferAttribute(colorIdxs, 1));
    geo.setAttribute('aTier', new THREE.BufferAttribute(tiers, 1));
    return geo;
  }, [data]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useFrame(({ clock, gl }, delta) => {
    if (!shaderRef.current) return;
    const u = shaderRef.current.uniforms;
    const { progress, audioEnergy, audioBass } = busRef.current;

    u.uProgress.value = progress;
    u.uTime.value = clock.getElapsedTime();
    u.uPixelRatio.value = gl.getPixelRatio();
    u.uAudioEnergy.value = audioEnergy;
    u.uAudioBass.value = audioBass;

    const blend = 1 - Math.exp(-5.0 * delta);
    _targetDeep.set(theme.foliage.deep);
    _targetMid.set(theme.foliage.mid);
    _targetFrost.set(theme.foliage.frost);
    _targetSparkle.set(theme.foliage.sparkle);
    _targetGold.set(theme.id === 'frozen' ? '#E0F7FF' : theme.id === 'volt' ? '#FDE68A' : '#FFE4B5');

    u.uColorDeep.value.lerp(_targetDeep, blend);
    u.uColorMid.value.lerp(_targetMid, blend);
    u.uColorFrost.value.lerp(_targetFrost, blend);
    u.uColorSparkle.value.lerp(_targetSparkle, blend);
    u.uColorGold.value.lerp(_targetGold, blend);
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      <shaderMaterial
        ref={shaderRef}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
};