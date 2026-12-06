import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TreeThemeConfig } from '../types';

const snowVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uColorMain;
  uniform vec3 uColorAccent;
  uniform vec3 uColorPetal;

  attribute float aScale;
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aKind; // 0 = soft snowflake, 1 = stardust mist, 2 = romantic rose petal

  varying vec3 vColor;
  varying float vAlpha;
  varying float vRot;
  varying float vKind;

  void main() {
    vec3 pos = position;
    float span = 28.0;
    float fallSpeed = mix(0.32 + aSpeed * 0.42, 0.24 + aSpeed * 0.3, step(1.5, aKind));
    pos.y = mod(pos.y - uTime * fallSpeed + 12.0, span) - 12.0;

    // Gentle dreamy drift
    float swayAmp = mix(0.6, 1.15, step(1.5, aKind));
    pos.x += sin(uTime * 0.45 + aPhase + pos.y * 0.22) * swayAmp;
    pos.z += cos(uTime * 0.38 + aPhase * 1.3 + pos.y * 0.18) * swayAmp;

    vec3 col = uColorMain;
    if (aKind > 1.5) col = uColorPetal;
    else if (aKind > 0.5) col = uColorAccent;
    vColor = col * 0.88;
    vKind = aKind;

    float edgeFade = smoothstep(-12.0, -7.0, pos.y) * smoothstep(16.0, 10.5, pos.y);
    float twinkle = 0.78 + 0.22 * sin(uTime * 1.3 + aPhase * 3.0);
    vAlpha = edgeFade * twinkle * mix(0.54, 0.66, step(1.5, aKind));
    vRot = uTime * (0.35 + aSpeed * 0.4) + aPhase;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float sizeMul = mix(26.0, 38.0, step(1.5, aKind));
    gl_PointSize = clamp((sizeMul * aScale) * uPixelRatio * (1.0 / max(1.8, -mvPos.z)), 2.0, 22.0);
  }
`;

const snowFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vRot;
  varying float vKind;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float c = cos(vRot);
    float s = sin(vRot);
    p = mat2(c, -s, s, c) * p;

    float r = length(p);
    if (r > 0.5) discard;

    float shape = 0.0;
    if (vKind > 1.5) {
      // Soft out-of-focus fluttering rose petal silhouette
      vec2 petalP = vec2(p.x * 1.6, p.y * 1.05);
      float pd = length(petalP);
      shape = smoothstep(0.5, 0.18, pd);
    } else {
      // Soft-focus crystalline snowflake
      float angle = atan(p.y, p.x);
      float hexSpoke = pow(abs(cos(angle * 3.0)), 4.0);
      float core = smoothstep(0.5, 0.12, r);
      shape = core * (0.62 + 0.38 * hexSpoke);
    }

    float alpha = shape * vAlpha;
    if (alpha < 0.015) discard;

    gl_FragColor = vec4(vColor, alpha);
  }
`;

interface SnowfallProps {
  count?: number;
  theme: TreeThemeConfig;
}

const _cMain = new THREE.Color();
const _cAccent = new THREE.Color();
const _cPetal = new THREE.Color();

export const Snowfall: React.FC<SnowfallProps> = ({ count = 420, theme }) => {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uColorMain: { value: new THREE.Color(theme.snow.color) },
      uColorAccent: { value: new THREE.Color(theme.snow.accent) },
      uColorPetal: { value: new THREE.Color(theme.snow.petalColor) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const scales = new Float32Array(count);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const kinds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const r = 4.2 + Math.random() * 26;
      const theta = Math.random() * Math.PI * 2;
      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = -12 + Math.random() * 28;
      positions[i * 3 + 2] = Math.sin(theta) * r;

      scales[i] = 0.55 + Math.random() * 1.1;
      speeds[i] = Math.random();
      phases[i] = Math.random() * Math.PI * 2;

      const roll = Math.random();
      // 46% soft snowflakes, 18% subtle stardust, 36% romantic floating pink petals
      kinds[i] = roll < 0.46 ? 0 : roll < 0.64 ? 1 : 2;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
    return geo;
  }, [count]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useFrame(({ clock, gl }, delta) => {
    if (!matRef.current) return;
    const u = matRef.current.uniforms;
    u.uTime.value = clock.getElapsedTime();
    u.uPixelRatio.value = gl.getPixelRatio();

    const blend = 1 - Math.exp(-4 * delta);
    _cMain.set(theme.snow.color);
    _cAccent.set(theme.snow.accent);
    _cPetal.set(theme.snow.petalColor);
    u.uColorMain.value.lerp(_cMain, blend);
    u.uColorAccent.value.lerp(_cAccent, blend);
    u.uColorPetal.value.lerp(_cPetal, blend);
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      <shaderMaterial
        ref={matRef}
        vertexShader={snowVertexShader}
        fragmentShader={snowFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
};
