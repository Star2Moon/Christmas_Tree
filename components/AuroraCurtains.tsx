import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';

const auroraVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uAudioEnergy;
  uniform float uLayerOffset;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // 3D undulating northern-lights silk curtain wave
    float speed = 0.55 + uAudioEnergy * 0.45;
    float waveA = sin(uv.x * 16.0 + uTime * speed + uLayerOffset) * 2.2;
    float waveB = cos(uv.x * 9.0 - uTime * (speed * 0.72) + uLayerOffset * 1.7) * 1.6;
    float verticalRibbon = sin(uv.y * 3.14159);

    vec3 radialDir = normalize(vec3(pos.x, 0.0, pos.z));
    pos += radialDir * (waveA + waveB) * (0.45 + 0.55 * verticalRibbon);
    pos.y += sin(uv.x * 12.0 + uTime * 0.4 + uLayerOffset) * 1.35 * verticalRibbon;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const auroraFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uAudioEnergy;
  uniform float uAudioBass;
  uniform float uLayerOffset;
  uniform vec3 uColorPrimary;
  uniform vec3 uColorSecondary;
  uniform vec3 uColorAccent;

  varying vec2 vUv;

  void main() {
    // Vertical silk folds & luminous curtain striations
    float fold1 = 0.5 + 0.5 * sin(vUv.x * 28.0 + uTime * 0.42 + uLayerOffset);
    float fold2 = 0.5 + 0.5 * sin(vUv.x * 58.0 - uTime * 0.65 + vUv.y * 2.5);
    float rays = pow(fold1 * 0.62 + fold2 * 0.38, 1.85);

    // Smooth vertical curtain fade (luminous bottom hem softly rising & dissolving upward)
    float bottomGlow = smoothstep(0.0, 0.24, vUv.y);
    float topFade = smoothstep(1.0, 0.16, vUv.y);
    float sideFade = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);

    vec3 lowCol = mix(uColorPrimary, uColorAccent, 0.4 + 0.4 * sin(vUv.x * 10.0 + uTime * 0.3));
    vec3 col = mix(lowCol, uColorSecondary, smoothstep(0.15, 0.82, vUv.y));

    float energyBoost = 0.21 + uAudioEnergy * 0.16 + uAudioBass * 0.11;
    float alpha = rays * bottomGlow * topFade * sideFade * energyBoost;
    if (alpha < 0.008) discard;

    gl_FragColor = vec4(col * (0.86 + rays * 0.32), alpha);
  }
`;

interface AuroraCurtainsProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _cA = new THREE.Color();
const _cB = new THREE.Color();
const _cC = new THREE.Color();

/**
 * 3-Layer 3D Undulating Translucent Aurora Borealis Silk Curtains arcing high above the stadium rim.
 */
export const AuroraCurtains: React.FC<AuroraCurtainsProps> = ({ busRef, theme }) => {
  const matRefs = useRef<Array<THREE.ShaderMaterial | null>>([]);

  const layers = useMemo(
    () => [
      { id: 0, radius: 36, height: 11.5, y: 17.5, arc: Math.PI * 1.45, rotY: 0.4, offset: 0.0 },
      { id: 1, radius: 42, height: 13.5, y: 19.8, arc: Math.PI * 1.55, rotY: 2.5, offset: 2.1 },
      { id: 2, radius: 48, height: 15.0, y: 21.5, arc: Math.PI * 1.65, rotY: 4.3, offset: 4.2 },
    ],
    []
  );

  const geometries = useMemo(
    () =>
      layers.map(
        (l) => new THREE.CylinderGeometry(l.radius, l.radius * 1.04, l.height, 96, 12, true, 0, l.arc)
      ),
    [layers]
  );

  const uniformList = useMemo(
    () =>
      layers.map((l) => ({
        uTime: { value: 0 },
        uAudioEnergy: { value: 0 },
        uAudioBass: { value: 0 },
        uLayerOffset: { value: l.offset },
        uColorPrimary: { value: new THREE.Color(theme.sky.auroraPrimary) },
        uColorSecondary: { value: new THREE.Color(theme.sky.auroraSecondary) },
        uColorAccent: { value: new THREE.Color(theme.sky.cloudTint) },
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layers]
  );

  useEffect(() => {
    return () => {
      geometries.forEach((g) => g.dispose());
    };
  }, [geometries]);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const { audioEnergy, audioBass } = busRef.current;
    const blend = 1 - Math.exp(-4.0 * delta);

    _cA.set(theme.sky.auroraPrimary);
    _cB.set(theme.sky.auroraSecondary);
    _cC.set(theme.sky.cloudTint);

    for (let i = 0; i < layers.length; i++) {
      const mat = matRefs.current[i];
      if (!mat) continue;
      mat.uniforms.uTime.value = t;
      mat.uniforms.uAudioEnergy.value = audioEnergy;
      mat.uniforms.uAudioBass.value = audioBass;
      mat.uniforms.uColorPrimary.value.lerp(_cA, blend);
      mat.uniforms.uColorSecondary.value.lerp(_cB, blend);
      mat.uniforms.uColorAccent.value.lerp(_cC, blend);
    }
  });

  return (
    <group>
      {layers.map((layer, idx) => (
        <mesh
          key={layer.id}
          geometry={geometries[idx]}
          position={[0, layer.y, 0]}
          rotation={[0, layer.rotY, 0]}
          renderOrder={1}
          frustumCulled={false}
        >
          <shaderMaterial
            ref={(el) => {
              matRefs.current[idx] = el;
            }}
            vertexShader={auroraVertexShader}
            fragmentShader={auroraFragmentShader}
            uniforms={uniformList[idx]}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
};
