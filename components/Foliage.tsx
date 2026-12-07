import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeParticle, TreeThemeConfig } from '../types';

const vertexShader = /* glsl */ `
  uniform float uGrowth;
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
    float isPrimaryRibbon = step(3.5, aColorIdx);
    float isGoldFiligree = step(2.5, aColorIdx) * (1.0 - isPrimaryRibbon);
    float isVeilFrost = step(1.5, aColorIdx) * (1.0 - isPrimaryRibbon) * (1.0 - isGoldFiligree);
    float isVeilMid = step(0.5, aColorIdx) * (1.0 - isPrimaryRibbon) * (1.0 - isGoldFiligree) * (1.0 - isVeilFrost);

    // Opening Spiral-Comet Growth Gate (0 -> 1):
    // Particles blossom smoothly from bottom to top right as the ascending spiral comet passes their tier!
    float growthHead = uGrowth * 1.08;
    float growthReveal = smoothstep(aTier - 0.015, aTier + 0.085, growthHead);
    float isGrowingPhase = 1.0 - step(0.998, uGrowth);
    float crestDist = growthHead - aTier;
    float growthCrest = isGrowingPhase
                      * exp(-pow(crestDist * 14.0, 2.0))
                      * step(-0.02, crestDist);

    vec3 baseCol = uColorDeep;
    if (isPrimaryRibbon > 0.5) {
      float shimmerMix = 0.5 + 0.5 * sin(aTier * 18.0 - uTime * 1.4 + aPhase);
      baseCol = mix(uColorFrost, uColorSparkle, 0.36 + 0.44 * shimmerMix);
    } else if (isGoldFiligree > 0.5) {
      baseCol = mix(uColorGold, uColorSparkle, 0.32 + 0.28 * sin(uTime * 1.9 + aPhase * 2.0));
    } else if (isVeilFrost > 0.5) {
      baseCol = uColorFrost;
    } else if (isVeilMid > 0.5) {
      baseCol = uColorMid;
    }

    // Per-particle staggered arrival & nebula release
    float staggered = clamp((uProgress - (1.0 - aSpeed * 0.6) * 0.24) / 0.76, 0.0, 1.0);
    float eased = easeOutCubic(staggered);

    // Sweeping cosmic vortex swirl while morphing between nebula and tree
    vec3 mixedPos = mix(position, aTargetPos, eased);
    float swirlAmt = sin(eased * 3.14159265) * 2.45;
    float swirlAngle = swirlAmt * (0.6 + aSpeed * 0.4);
    float c = cos(swirlAngle);
    float s = sin(swirlAngle);
    mixedPos.xz = mat2(c, -s, s, c) * mixedPos.xz;

    // Gentle inward blossom settle as each tier is born during the opening spiral climb
    float birthExpand = 1.0 + (1.0 - growthReveal) * 0.22 * isGrowingPhase;
    mixedPos.xz *= birthExpand;
    mixedPos.y -= (1.0 - growthReveal) * 0.35 * isGrowingPhase;

    // Silky micro-breath & bass-synced expansion
    float bassPulse = 1.0 + uAudioBass * (0.018 + isPrimaryRibbon * 0.022) * eased;
    mixedPos.xz *= bassPulse;
    float microSway = sin(uTime * 1.05 + aPhase + mixedPos.y * 0.42) * 0.032;
    float nebulaDrift = sin(uTime * 0.58 + aPhase) * 0.28 * (1.0 - eased);
    mixedPos.x += microSway * eased + nebulaDrift;
    mixedPos.z += cos(uTime * 0.92 + aPhase) * 0.03 * eased;

    // Ascending gossamer light wave traveling gracefully up the spiral ribbon
    float riseWave = exp(-pow(fract(aTier - uTime * (0.21 + uAudioEnergy * 0.14)) - 0.5, 2.0) * 32.0);
    float waveBoost = riseWave * (0.28 + uAudioEnergy * 0.44 + uAudioBass * 0.28) + growthCrest * 0.95;

    // Crisp diamond scintillation
    float twinkleRaw = sin(uTime * (1.35 + aSpeed * 1.55) + aPhase * 4.7);
    float diamondGlint = pow(max(0.0, twinkleRaw), 4.0);
    float twinkle = 0.66 + 0.34 * (0.5 + 0.5 * twinkleRaw);

    vSparkle = max(max(isGoldFiligree, isPrimaryRibbon * diamondGlint * 0.85), growthCrest * 0.9) * twinkle;

    float layerBrightness = isPrimaryRibbon * (0.98 + diamondGlint * 0.48)
                          + isGoldFiligree * (1.04 + diamondGlint * 0.54)
                          + isVeilFrost * 0.66
                          + isVeilMid * 0.48
                          + (1.0 - isPrimaryRibbon - isGoldFiligree - isVeilFrost - isVeilMid) * 0.34;

    vColor = baseCol * (layerBrightness + waveBoost * (0.55 + isPrimaryRibbon * 0.45))
           + uColorGold * (waveBoost * 0.22 * isPrimaryRibbon + growthCrest * 0.45);

    float layerAlpha = isPrimaryRibbon * 0.72
                     + isGoldFiligree * 0.78
                     + isVeilFrost * 0.44
                     + isVeilMid * 0.28
                     + (1.0 - isPrimaryRibbon - isGoldFiligree - isVeilFrost - isVeilMid) * 0.18;

    vAlpha = mix(layerAlpha * 0.78, layerAlpha, eased) * (0.72 + 0.28 * twinkle) * growthReveal;

    vec4 mvPosition = modelViewMatrix * vec4(mixedPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float sizeBase = mix(7.2, 12.2, max(isPrimaryRibbon * 0.72, isGoldFiligree))
                   * aScale
                   * (1.0 + diamondGlint * 0.26 + waveBoost * 0.22);
    gl_PointSize = clamp(sizeBase * uPixelRatio * (1.0 / max(1.2, -mvPosition.z)), 1.05, 9.5) * step(0.005, growthReveal);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vSparkle;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.008) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float dist = length(uv);
    if (dist > 0.5) discard;

    // Razor-fine diamond pinpoint core + silky gossamer micro-halo
    float core = exp(-dist * 10.8);
    float halo = smoothstep(0.5, 0.06, dist) * 0.38;
    float baseShape = core + halo * 0.46;

    // Delicate optical 4-point diamond star glint strictly on sparkling filigree & hem highlights
    float starCross = exp(-abs(uv.x) * 26.0) * exp(-abs(uv.y) * 5.8)
                    + exp(-abs(uv.y) * 26.0) * exp(-abs(uv.x) * 5.8);

    float shape = mix(baseShape, max(baseShape, starCross * 0.52), vSparkle);
    float alpha = clamp(shape * vAlpha, 0.0, 1.0);
    if (alpha < 0.01) discard;

    vec3 finalCol = vColor + vec3(0.32, 0.3, 0.34) * (core * (0.18 + vSparkle * 0.42));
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
      uGrowth: { value: 0 },
      uProgress: { value: 1 },
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uAudioBass: { value: 0 },
      uColorDeep: { value: new THREE.Color(theme.foliage.deep) },
      uColorMid: { value: new THREE.Color(theme.foliage.mid) },
      uColorFrost: { value: new THREE.Color(theme.foliage.frost) },
      uColorSparkle: { value: new THREE.Color(theme.foliage.sparkle) },
      uColorGold: { value: new THREE.Color(theme.ribbon.secondary) },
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
    const { growthProgress, progress, audioEnergy, audioBass } = busRef.current;

    u.uGrowth.value = growthProgress;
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
    _targetGold.set(theme.ribbon.secondary);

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