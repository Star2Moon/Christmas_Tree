import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_RADIUS, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

const silkRibbonVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform float uAudioBass;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // Gentle expanding spiral dissolution when tree unleashes into stardust
    float explode = 1.0 - smoothstep(0.15, 1.0, uProgress);
    float radialExpand = 1.0 + explode * 2.0 + uAudioBass * 0.018;
    pos.x *= radialExpand;
    pos.z *= radialExpand;

    // Subtle silk breeze undulation along the ribbon path
    pos.y += sin(uv.x * 14.0 - uTime * 1.15) * 0.055 + explode * sin(uv.x * 18.0) * 1.4;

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
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uEmissive;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 viewDir = normalize(vViewPos);
    float facing = abs(dot(viewDir, normalize(vNormalView)));
    float satinEdge = pow(1.0 - facing, 1.6);

    // Soft cross-ribbon silk weave sheen (bright delicate border, translucent silky core)
    float edgeDist = abs(vUv.y - 0.5) * 2.0; // 0 at center, 1 at top/bottom hem
    float hemPiping = smoothstep(0.68, 0.96, edgeDist) * 0.34;
    float centerSoft = 1.0 - smoothstep(0.84, 1.0, edgeDist);

    // Flowing luminous silk wave + racing encore comet shimmer along the spiral
    float silkWave = 0.5 + 0.5 * sin(vUv.x * 18.0 - uTime * (1.35 + uAudioEnergy * 1.1));
    float comet = pow(0.5 + 0.5 * sin(vUv.x * 6.28318 * 2.0 - uTime * 2.4), 10.0) * (0.42 + uAudioEnergy * 0.55);
    float softSheen = pow(silkWave, 2.2) * (0.28 + uAudioEnergy * 0.22) + comet;

    vec3 gradCol = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(vUv.x * 8.0 - uTime * 0.5));
    vec3 finalCol = gradCol * (0.86 + facing * 0.18)
                  + uEmissive * (softSheen * 0.54 + hemPiping * 0.48 + satinEdge * 0.28);

    // Soft highlight roll-off keeps Bloom silky and never blown out
    finalCol = min(finalCol, vec3(1.22));

    float endFade = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
    float morphAlpha = smoothstep(0.1, 0.88, uProgress);
    float alpha = (0.44 + hemPiping * 0.34 + softSheen * 0.2) * centerSoft * endFade * morphAlpha;

    if (alpha < 0.01) discard;
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

interface AuroraRibbonProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();
const _c3 = new THREE.Color();

/**
 * Builds a single mathematically smooth conic-helix flat silk ribbon strip wrapping the tree 3.8 turns.
 * Eliminates the jagged branch-following zig-zag of the previous twin tubes.
 */
const buildSmoothSilkRibbonGeo = (turns = 3.8, samples = 240): THREE.BufferGeometry => {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const yNorm = 0.045 + t * 0.9;
    const angle = t * Math.PI * 2 * turns;

    // Pure smooth conic envelope hugging the outer satin tree silhouette gracefully
    const r = Math.pow(1 - yNorm, 0.91) * (TREE_BASE_RADIUS * 0.92) + 0.28;
    const y = TREE_BASE_Y + yNorm * TREE_HEIGHT;

    const cx = Math.cos(angle) * r;
    const cz = Math.sin(angle) * r;

    // Graceful width taper near base & star apex
    const endTaper = Math.max(0, Math.sin(Math.min(1, Math.max(0, t)) * Math.PI));
    const halfWidth = (0.12 + 0.08 * Math.pow(endTaper, 0.45)) * (1.0 - t * 0.28);

    // Tilt ribbon strip slightly along the tree's conic slope so it drapes naturally like couture silk
    const outX = Math.cos(angle);
    const outZ = Math.sin(angle);
    const slopeLean = 0.26;

    // Bottom hem vertex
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
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const ribbonGeo = useMemo(() => buildSmoothSilkRibbonGeo(3.8, 240), []);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uProgress: { value: 1 },
      uAudioBass: { value: 0 },
      uAudioEnergy: { value: 0 },
      uPrimary: { value: new THREE.Color(theme.ribbon.primary) },
      uSecondary: { value: new THREE.Color(theme.ribbon.secondary) },
      uEmissive: { value: new THREE.Color(theme.ribbon.emissive) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      ribbonGeo.dispose();
    };
  }, [ribbonGeo]);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const { progress, audioBass, audioEnergy } = busRef.current;
    const blend = 1 - Math.exp(-5 * delta);

    _c1.set(theme.ribbon.primary);
    _c2.set(theme.ribbon.secondary);
    _c3.set(theme.ribbon.emissive);

    if (matRef.current) {
      matRef.current.uniforms.uTime.value = t;
      matRef.current.uniforms.uProgress.value = progress;
      matRef.current.uniforms.uAudioBass.value = audioBass;
      matRef.current.uniforms.uAudioEnergy.value = audioEnergy;
      matRef.current.uniforms.uPrimary.value.lerp(_c1, blend);
      matRef.current.uniforms.uSecondary.value.lerp(_c2, blend);
      matRef.current.uniforms.uEmissive.value.lerp(_c3, blend);
    }
  });

  return (
    <mesh geometry={ribbonGeo} renderOrder={2}>
      <shaderMaterial
        ref={matRef}
        vertexShader={silkRibbonVertexShader}
        fragmentShader={silkRibbonFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.NormalBlending}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
};
