import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TreeThemeConfig } from '../types';

const snowVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uColorMain;
  uniform vec3 uColorAccent;

  attribute float aScale;
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aKind; // 0 = 6-point dendritic crystal snowflake, 1 = fine frost diamond speck

  varying vec3 vColor;
  varying float vAlpha;
  varying float vRot;
  varying float vKind;

  void main() {
    vec3 pos = position;
    float span = 29.0;
    float fallSpeed = 0.26 + aSpeed * 0.36;
    pos.y = mod(pos.y - uTime * fallSpeed + 13.0, span) - 12.0;

    // Gentle wintry breeze drift
    float swayAmp = 0.52 + aSpeed * 0.42;
    pos.x += sin(uTime * 0.42 + aPhase + pos.y * 0.2) * swayAmp;
    pos.z += cos(uTime * 0.35 + aPhase * 1.3 + pos.y * 0.16) * swayAmp;

    vColor = mix(uColorMain, uColorAccent, step(0.5, aKind) * 0.45) * 0.94;
    vKind = aKind;

    float edgeFade = smoothstep(-12.0, -7.2, pos.y) * smoothstep(17.0, 11.5, pos.y);
    float twinkle = 0.74 + 0.26 * sin(uTime * 1.45 + aPhase * 3.7);
    vAlpha = edgeFade * twinkle * mix(0.68, 0.52, step(0.5, aKind));
    vRot = uTime * (0.28 + aSpeed * 0.38) + aPhase;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    // Larger point size on true hexagonal crystals so 6-fold dendritic branches read crisply
    float sizeMul = mix(42.0, 18.0, step(0.5, aKind));
    gl_PointSize = clamp((sizeMul * aScale) * uPixelRatio * (1.0 / max(1.8, -mvPos.z)), 2.2, 26.0);
  }
`;

const snowFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vRot;
  varying float vKind;

  // Distance from 2D point p to line segment a -> b
  float sdSegment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
  }

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float r = length(p);
    if (r > 0.5) discard;

    float shape = 0.0;

    if (vKind < 0.5) {
      // True 6-Point Dendritic Crystalline Hexagonal Snowflake
      float c = cos(vRot);
      float s = sin(vRot);
      vec2 rp = mat2(c, -s, s, c) * p;

      // Fold polar angle into 6-fold symmetry sector [-PI/6, PI/6], then mirror Y
      float ang = atan(rp.y, rp.x);
      float sector = mod(ang + 0.5235987756, 1.0471975512) - 0.5235987756;
      vec2 q = vec2(cos(sector), abs(sin(sector))) * r;

      // 1. Main crystal spine from center to tip (0 -> 0.43)
      float dSpine = sdSegment(q, vec2(0.0, 0.0), vec2(0.43, 0.0));
      float spine = smoothstep(0.024, 0.005, dSpine);

      // 2. Inner 60-degree dendritic V-branch
      float dBranch1 = sdSegment(q, vec2(0.16, 0.0), vec2(0.28, 0.115));
      float branch1 = smoothstep(0.021, 0.004, dBranch1);

      // 3. Outer 60-degree dendritic V-branch
      float dBranch2 = sdSegment(q, vec2(0.28, 0.0), vec2(0.38, 0.088));
      float branch2 = smoothstep(0.019, 0.004, dBranch2);

      // 4. Delicate inner hexagonal crystal plate + soft frost aura
      float hexDist = q.x * 0.8660254 + q.y * 0.5;
      float hexPlate = smoothstep(0.105, 0.075, hexDist) * 0.65;
      float softGlow = exp(-r * 7.8) * 0.34;

      shape = clamp(max(max(spine, max(branch1, branch2)), hexPlate) + softGlow, 0.0, 1.0);
    } else {
      // Fine crystalline frost speck
      shape = exp(-r * 9.2) + smoothstep(0.5, 0.12, r) * 0.28;
    }

    float alpha = shape * vAlpha;
    if (alpha < 0.012) discard;

    gl_FragColor = vec4(vColor, alpha);
  }
`;

interface SnowfallProps {
  count?: number;
  theme: TreeThemeConfig;
}

const _cMain = new THREE.Color();
const _cAccent = new THREE.Color();

export const Snowfall: React.FC<SnowfallProps> = ({ count = 240, theme }) => {
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uColorMain: { value: new THREE.Color(theme.snow.color) },
      uColorAccent: { value: new THREE.Color(theme.snow.accent) },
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
      const r = 3.8 + Math.random() * 25.0;
      const theta = Math.random() * Math.PI * 2;
      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = -12 + Math.random() * 29;
      positions[i * 3 + 2] = Math.sin(theta) * r;

      scales[i] = 0.62 + Math.random() * 1.15;
      speeds[i] = Math.random();
      phases[i] = Math.random() * Math.PI * 2;

      // 68% crisp 6-point dendritic snowflakes, 32% fine diamond frost dust
      kinds[i] = Math.random() < 0.68 ? 0 : 1;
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
    u.uColorMain.value.lerp(_cMain, blend);
    u.uColorAccent.value.lerp(_cAccent, blend);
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
