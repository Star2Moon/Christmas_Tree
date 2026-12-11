import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_RADIUS, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

const silkRibbonVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uGrowth;
  uniform float uProgress;
  uniform float uAudioBass;
  uniform float uPhaseOffset;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vGrowthReveal;
  varying float vGrowthCrest;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // Opening spiral-comet growth reveal (0 -> 1 along uv.x from tree base to star spire)
    float growthHead = uGrowth * 1.07;
    float reveal = smoothstep(uv.x - 0.015, uv.x + 0.075, growthHead);
    float isGrowing = 1.0 - step(0.998, uGrowth);
    float crest = isGrowing * exp(-pow((growthHead - uv.x) * 16.0, 2.0)) * step(-0.02, growthHead - uv.x);
    vGrowthReveal = reveal;
    vGrowthCrest = crest;

    // Gentle expanding spiral dissolution when palm opens into stardust nebula
    float explode = 1.0 - smoothstep(0.12, 0.98, uProgress);
    float swirlAngle = explode * (1.35 + uv.x * 0.85);
    float cs = cos(swirlAngle);
    float sn = sin(swirlAngle);
    pos.xz = mat2(cs, -sn, sn, cs) * pos.xz;

    float radialExpand = 1.0 + explode * 2.05 + uAudioBass * 0.022 + (1.0 - reveal) * 0.16 * isGrowing;
    pos.x *= radialExpand;
    pos.z *= radialExpand;

    // Flowing organza silk breeze undulation along the conic helix
    float breeze = sin(uv.x * 22.0 - uTime * 1.45 + uPhaseOffset) * 0.055
                 + cos(uv.y * 3.14159 - uTime * 1.1) * 0.018;
    pos.y += breeze + explode * sin(uv.x * 16.0 + uPhaseOffset) * 1.25;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const silkRibbonFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform float uAudioEnergy;
  uniform float uOpacityScale;
  uniform float uPhaseOffset;
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uEmissive;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vGrowthReveal;
  varying float vGrowthCrest;

  void main() {
    if (vGrowthReveal <= 0.005) discard;

    vec3 viewDir = normalize(vViewPos);
    float facing = abs(dot(viewDir, normalize(vNormalView)));
    float fresnelRim = pow(1.0 - facing, 1.75);

    // Gossamer translucent tulle center + crisp luminous double-hem golden piping
    float edgeDist = abs(vUv.y - 0.5) * 2.0; // 0 at center, 1 at top/bottom silk hem
    float hemGoldLine = smoothstep(0.70, 0.96, edgeDist);
    float innerPiping = exp(-pow((edgeDist - 0.62) * 12.0, 2.0)) * 0.35;
    float centerSoft = 1.0 - smoothstep(0.92, 1.0, edgeDist);

    // Subtle haute-couture woven diamond organza shimmer pattern
    float weaveA = sin(vUv.x * 190.0 + vUv.y * 22.0 - uTime * 0.8);
    float weaveB = sin(vUv.x * 190.0 - vUv.y * 22.0 - uTime * 0.8);
    float organzaShimmer = smoothstep(0.55, 0.98, weaveA * weaveB) * 0.24;

    // Flowing luminous silk wave + dual racing music-synced golden comets climbing the ribbon
    float silkWave = 0.5 + 0.5 * sin(vUv.x * 20.0 - uTime * (1.45 + uAudioEnergy * 1.15) + uPhaseOffset);
    float comet1 = pow(0.5 + 0.5 * sin(vUv.x * 6.28318 * 2.0 - uTime * 2.35 + uPhaseOffset), 12.0);
    float comet2 = pow(0.5 + 0.5 * sin(vUv.x * 6.28318 * 3.0 - uTime * 1.75 - uPhaseOffset), 16.0) * 0.65;
    float cometGlow = (comet1 + comet2) * (0.48 + uAudioEnergy * 0.62);

    float softSheen = pow(silkWave, 2.1) * (0.26 + uAudioEnergy * 0.24) + cometGlow + organzaShimmer;

    vec3 gradCol = mix(uSecondary, uPrimary, 0.42 + 0.45 * sin(vUv.x * 9.0 - uTime * 0.6 + uPhaseOffset));
    vec3 finalCol = gradCol * (0.88 + facing * 0.18)
                  + uEmissive * (softSheen * 0.58 + hemGoldLine * 0.68 + innerPiping * 0.32 + fresnelRim * 0.34 + vGrowthCrest * 0.85);

    // Controlled highlight roll-off keeps Bloom refined and preserves full translucency
    finalCol = min(finalCol, vec3(1.26));

    float endFade = smoothstep(0.0, 0.055, vUv.x) * smoothstep(1.0, 0.925, vUv.x);
    // Softly recedes to a whisper-faint cosmic veil in nebula mode so Polaroid gallery stays unobstructed
    float morphAlpha = mix(0.12, 1.0, smoothstep(0.08, 0.86, uProgress));
    float baseAlpha = (0.18 + hemGoldLine * 0.48 + innerPiping * 0.16 + softSheen * 0.24 + fresnelRim * 0.14);
    float alpha = baseAlpha * centerSoft * endFade * morphAlpha * vGrowthReveal * uOpacityScale;

    if (alpha < 0.008) discard;
    gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.92));
  }
`;

// Fine sparkling gold-sequin dust motes hugging the twin organza ribbons
const sequinVertexShader = /* glsl */ `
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
    float growthReveal = smoothstep(aTier - 0.02, aTier + 0.08, uGrowth * 1.07);
    if (growthReveal <= 0.005) {
      vAlpha = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float eased = 1.0 - pow(1.0 - clamp(uProgress, 0.0, 1.0), 3.0);
    vec3 pos = mix(aChaosPos, position, eased);

    pos.y += sin(uTime * 1.4 + aPhase * 6.2831) * 0.05;
    pos.x += cos(uTime * 1.1 + aPhase * 6.2831) * 0.035;

    float twinkleRaw = sin(uTime * (2.2 + fract(aPhase * 5.1) * 2.0) + aPhase * 19.0);
    float glint = pow(max(0.0, twinkleRaw), 5.0);

    vColor = mix(uGold, uSparkle, 0.35 + glint * 0.65) * (1.05 + glint * 0.42 + uAudioEnergy * 0.25);
    vAlpha = (0.38 + glint * 0.58) * growthReveal * mix(0.45, 1.0, eased);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aScale * (1.0 + glint * 0.45) * uPixelRatio * (18.0 / max(4.0, -mvPos.z)), 1.2, 6.8);
  }
`;

const sequinFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.01) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float core = exp(-d * 13.0);
    float crossGlint = (exp(-abs(uv.x) * 30.0) * exp(-abs(uv.y) * 6.5)
                      + exp(-abs(uv.y) * 30.0) * exp(-abs(uv.x) * 6.5)) * 0.48;
    float alpha = clamp((core + crossGlint) * vAlpha, 0.0, 1.0);
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

interface AuroraRibbonProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
const _c3 = new THREE.Color();

interface RibbonSpec {
  turns: number;
  angleOffset: number;
  radialPad: number;
  baseHalfWidth: number;
  samples: number;
}

/**
 * Builds a mathematically smooth 3D draped conic-helix organza silk ribbon mesh
 * with gentle couture pleat undulation and natural conic slope tilt.
 */
const buildSmoothSilkRibbonGeo = ({
  turns,
  angleOffset,
  radialPad,
  baseHalfWidth,
  samples,
}: RibbonSpec): THREE.BufferGeometry => {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const yNorm = 0.032 + t * 0.925;
    const angle = t * Math.PI * 2 * turns + angleOffset;

    // Gentle vertical wave drape so the ribbon hangs organically around the translucent cone
    const drapeWave = Math.sin(t * Math.PI * 2 * turns * 3.0 + angleOffset) * 0.045 * (1 - yNorm * 0.6);
    const r = Math.pow(1 - yNorm, 0.93) * (TREE_BASE_RADIUS * 0.95) + radialPad;
    const y = TREE_BASE_Y + yNorm * TREE_HEIGHT + drapeWave;

    const cx = Math.cos(angle) * r;
    const cz = Math.sin(angle) * r;

    const endTaper = Math.max(0, Math.sin(Math.min(1, Math.max(0, t)) * Math.PI));
    const halfWidth =
      baseHalfWidth * (0.62 + 0.52 * Math.pow(endTaper, 0.42)) * (1.0 - t * 0.36);

    const outX = Math.cos(angle);
    const outZ = Math.sin(angle);
    const slopeLean = 0.30;

    // Bottom hem vertex (flares slightly outward like draped silk organza)
    positions.push(
      cx + outX * halfWidth * slopeLean,
      y - halfWidth,
      cz + outZ * halfWidth * slopeLean
    );
    uvs.push(t, 0);

    // Top hem vertex
    positions.push(
      cx - outX * halfWidth * slopeLean,
      y + halfWidth,
      cz - outZ * halfWidth * slopeLean
    );
    uvs.push(t, 1);

    if (i < samples) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
};

export const AuroraRibbon: React.FC<AuroraRibbonProps> = ({ busRef, theme }) => {
  const primaryMatRef = useRef<THREE.ShaderMaterial>(null);
  const secondaryMatRef = useRef<THREE.ShaderMaterial>(null);
  const sequinMatRef = useRef<THREE.ShaderMaterial>(null);

  // Primary sweeping golden organza ribbon + Secondary counter-phased slender filigree silk ribbon
  const primaryGeo = useMemo(
    () =>
      buildSmoothSilkRibbonGeo({
        turns: 4.5,
        angleOffset: 0.35,
        radialPad: 0.20,
        baseHalfWidth: 0.165,
        samples: 280,
      }),
    []
  );

  const secondaryGeo = useMemo(
    () =>
      buildSmoothSilkRibbonGeo({
        turns: 5.1,
        angleOffset: Math.PI + 0.45,
        radialPad: 0.14,
        baseHalfWidth: 0.088,
        samples: 260,
      }),
    []
  );

  // 420 sparkling champagne-gold sequin motes hugging both ribbon hems
  const sequinGeo = useMemo(() => {
    const count = 420;
    const positions = new Float32Array(count * 3);
    const chaosPositions = new Float32Array(count * 3);
    const tiers = new Float32Array(count);
    const phases = new Float32Array(count);
    const scales = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const isSecond = i % 3 === 0;
      const t = (i + Math.random()) / count;
      const yNorm = 0.035 + t * 0.92;
      const turns = isSecond ? 5.1 : 4.5;
      const offset = isSecond ? Math.PI + 0.45 : 0.35;
      const angle = t * Math.PI * 2 * turns + offset + (Math.random() - 0.5) * 0.08;

      const r =
        Math.pow(1 - yNorm, 0.93) * (TREE_BASE_RADIUS * 0.95) +
        (isSecond ? 0.15 : 0.22) +
        (Math.random() - 0.5) * 0.08;
      const hemSide = Math.random() < 0.5 ? -1 : 1;
      const y =
        TREE_BASE_Y +
        yNorm * TREE_HEIGHT +
        hemSide * (isSecond ? 0.08 : 0.15) * (1 - t * 0.35) +
        (Math.random() - 0.5) * 0.05;

      positions[i * 3] = Math.cos(angle) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(angle) * r;

      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const cr = 9.5 + Math.random() * 12.0;
      chaosPositions[i * 3] = cr * Math.sin(phi) * Math.cos(theta);
      chaosPositions[i * 3 + 1] = cr * Math.sin(phi) * Math.sin(theta) * 0.8 + 0.8;
      chaosPositions[i * 3 + 2] = cr * Math.cos(phi);

      tiers[i] = t;
      phases[i] = Math.random();
      scales[i] = 1.6 + Math.random() * 2.4;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aChaosPos', new THREE.BufferAttribute(chaosPositions, 3));
    geo.setAttribute('aTier', new THREE.BufferAttribute(tiers, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    return geo;
  }, []);

  const primaryUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uGrowth: { value: 0 },
      uProgress: { value: 1 },
      uAudioBass: { value: 0 },
      uAudioEnergy: { value: 0 },
      uOpacityScale: { value: 0.88 },
      uPhaseOffset: { value: 0.0 },
      uPrimary: { value: new THREE.Color(theme.ribbon.primary) },
      uSecondary: { value: new THREE.Color(theme.ribbon.secondary) },
      uEmissive: { value: new THREE.Color(theme.ribbon.emissive) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const secondaryUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uGrowth: { value: 0 },
      uProgress: { value: 1 },
      uAudioBass: { value: 0 },
      uAudioEnergy: { value: 0 },
      uOpacityScale: { value: 0.72 },
      uPhaseOffset: { value: 2.35 },
      uPrimary: { value: new THREE.Color(theme.ribbon.secondary) },
      uSecondary: { value: new THREE.Color(theme.ribbon.primary) },
      uEmissive: { value: new THREE.Color(theme.ribbon.emissive) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const sequinUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uGrowth: { value: 0 },
      uProgress: { value: 1 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioEnergy: { value: 0 },
      uGold: { value: new THREE.Color(theme.ribbon.secondary) },
      uSparkle: { value: new THREE.Color(theme.ribbon.emissive) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      primaryGeo.dispose();
      secondaryGeo.dispose();
      sequinGeo.dispose();
    };
  }, [primaryGeo, secondaryGeo, sequinGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { growthProgress, progress, audioBass, audioEnergy } = busRef.current;
    const blend = 1 - Math.exp(-5 * delta);

    _c1.set(theme.ribbon.primary);
    _c2.set(theme.ribbon.secondary);
    _c3.set(theme.ribbon.emissive);

    if (primaryMatRef.current) {
      const u = primaryMatRef.current.uniforms;
      u.uTime.value = t;
      u.uGrowth.value = growthProgress;
      u.uProgress.value = progress;
      u.uAudioBass.value = audioBass;
      u.uAudioEnergy.value = audioEnergy;
      u.uPrimary.value.lerp(_c1, blend);
      u.uSecondary.value.lerp(_c2, blend);
      u.uEmissive.value.lerp(_c3, blend);
    }

    if (secondaryMatRef.current) {
      const u = secondaryMatRef.current.uniforms;
      u.uTime.value = t;
      u.uGrowth.value = growthProgress;
      u.uProgress.value = progress;
      u.uAudioBass.value = audioBass;
      u.uAudioEnergy.value = audioEnergy;
      u.uPrimary.value.lerp(_c2, blend);
      u.uSecondary.value.lerp(_c1, blend);
      u.uEmissive.value.lerp(_c3, blend);
    }

    if (sequinMatRef.current) {
      const u = sequinMatRef.current.uniforms;
      u.uTime.value = t;
      u.uGrowth.value = growthProgress;
      u.uProgress.value = progress;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uAudioEnergy.value = audioEnergy;
      u.uGold.value.lerp(_c2, blend);
      u.uSparkle.value.lerp(_c3, blend);
    }
  });

  return (
    <group>
      {/* 1. Primary 4.5-Turn Flowing Champagne-Gold Organza Silk Ribbon */}
      <mesh geometry={primaryGeo} frustumCulled={false} renderOrder={2}>
        <shaderMaterial
          ref={primaryMatRef}
          vertexShader={silkRibbonVertexShader}
          fragmentShader={silkRibbonFragmentShader}
          uniforms={primaryUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* 2. Counter-Phased 5.1-Turn Filigree Golden Tulle Streamer */}
      <mesh geometry={secondaryGeo} frustumCulled={false} renderOrder={2}>
        <shaderMaterial
          ref={secondaryMatRef}
          vertexShader={silkRibbonVertexShader}
          fragmentShader={silkRibbonFragmentShader}
          uniforms={secondaryUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* 3. Sparkling Golden Sequin Motes drifting along the ribbon hems */}
      <points geometry={sequinGeo} frustumCulled={false} renderOrder={3}>
        <shaderMaterial
          ref={sequinMatRef}
          vertexShader={sequinVertexShader}
          fragmentShader={sequinFragmentShader}
          uniforms={sequinUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
};
