import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_RADIUS, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

interface SpiralGrowthCometProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const headVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const headFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uCoreColor;
  uniform vec3 uGlowColor;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);
    if (d > 1.0 || uOpacity <= 0.002) discard;

    float core = exp(-d * 16.0) * 2.1;
    float hRay = exp(-abs(p.y) * 44.0) * exp(-abs(p.x) * 3.4) * 1.25;
    float vRay = exp(-abs(p.x) * 44.0) * exp(-abs(p.y) * 3.4) * 1.25;
    float halo = exp(-d * 4.2) * smoothstep(1.0, 0.1, d) * 0.55;

    vec3 col = uCoreColor * (core + hRay + vRay) + uGlowColor * halo;
    float alpha = clamp((core + hRay + vRay + halo) * uOpacity, 0.0, 1.0);
    if (alpha < 0.008) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const trailVertexShader = /* glsl */ `
  uniform float uGrowth;
  uniform float uFade;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec3 uColorHead;
  uniform vec3 uColorTail;

  attribute float aLag;     // 0..1 position along trailing wake behind comet head
  attribute vec3 aJitter;   // small organic radial/vertical scatter
  attribute float aScale;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // Trail spans ~0.24 normalized height behind the ascending spiral comet head
    float headT = uGrowth * 1.04;
    float sampleT = headT - aLag * 0.24;

    float activeMask = step(0.002, sampleT) * step(sampleT, 1.02);
    float clampedT = clamp(sampleT, 0.0, 1.0);

    // Exact 5.2-turn spiral path matching the primary pearl-blush tulle ribbon
    float angle = clampedT * 6.2831853 * 5.2;
    float coneR = pow(max(0.0, 1.0 - clampedT), 0.94) * (${(TREE_BASE_RADIUS * 0.97).toFixed(3)}) + 0.06;

    // Slight gentle outward drift as wake particles age behind the comet
    float wakeSpread = aLag * 0.22;
    vec3 spiralPos = vec3(
      cos(angle) * (coneR + aJitter.x * wakeSpread),
      ${TREE_BASE_Y.toFixed(2)} + clampedT * ${TREE_HEIGHT.toFixed(2)} + aJitter.y * wakeSpread - aLag * 0.12,
      sin(angle) * (coneR + aJitter.z * wakeSpread)
    );

    float tailFade = pow(1.0 - aLag, 1.85);
    float twinkle = 0.72 + 0.28 * sin(uTime * 11.0 + aLag * 32.0);

    vColor = mix(uColorTail, uColorHead, pow(1.0 - aLag, 2.2)) * (1.15 + (1.0 - aLag) * 0.7);
    vAlpha = activeMask * tailFade * twinkle * uFade;

    vec4 mvPos = modelViewMatrix * vec4(spiralPos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float ptSize = aScale * (0.45 + 0.85 * tailFade) * uPixelRatio * (20.0 / max(1.8, -mvPos.z));
    gl_PointSize = clamp(ptSize, 1.0, 11.0) * activeMask;
  }
`;

const trailFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.006) discard;
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float glow = exp(-d * 9.5) + smoothstep(0.5, 0.08, d) * 0.35;
    gl_FragColor = vec4(vColor, clamp(glow * vAlpha, 0.0, 1.0));
  }
`;

const _tmpQuat = new THREE.Quaternion();
const _cCore = new THREE.Color();
const _cGlow = new THREE.Color();

/**
 * Video 1 Signature Opening Ritual:
 * A luminous champagne-gold shooting star races up the 5.2-turn conical spiral from base to apex,
 * leaving a shimmering 220-particle diamond wake as it weaves the tree into existence and ignites the top star.
 */
export const SpiralGrowthComet: React.FC<SpiralGrowthCometProps> = ({ busRef, theme }) => {
  const headMeshRef = useRef<THREE.Mesh>(null);
  const headMatRef = useRef<THREE.ShaderMaterial>(null);
  const trailMatRef = useRef<THREE.ShaderMaterial>(null);
  const cometLightRef = useRef<THREE.PointLight>(null);

  const headUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uCoreColor: { value: new THREE.Color(theme.star.core) },
      uGlowColor: { value: new THREE.Color(theme.pedestal.ring) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const trailGeo = useMemo(() => {
    const count = 220;
    const positions = new Float32Array(count * 3);
    const lags = new Float32Array(count);
    const jitters = new Float32Array(count * 3);
    const scales = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      lags[i] = i / count;
      jitters[i * 3] = (Math.random() - 0.5) * 2.0;
      jitters[i * 3 + 1] = (Math.random() - 0.5) * 2.0;
      jitters[i * 3 + 2] = (Math.random() - 0.5) * 2.0;
      scales[i] = 0.8 + Math.random() * 1.4;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aLag', new THREE.BufferAttribute(lags, 1));
    geo.setAttribute('aJitter', new THREE.BufferAttribute(jitters, 3));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    return geo;
  }, []);

  const trailUniforms = useMemo(
    () => ({
      uGrowth: { value: 0 },
      uFade: { value: 1 },
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uColorHead: { value: new THREE.Color(theme.star.core) },
      uColorTail: { value: new THREE.Color(theme.pedestal.ring) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    return () => {
      trailGeo.dispose();
    };
  }, [trailGeo]);

  useFrame(({ clock, camera, gl }, delta) => {
    const g = busRef.current.growthProgress;
    const isGrowing = g < 0.998;
    const blend = 1 - Math.exp(-5.0 * delta);

    _cCore.set(theme.star.core);
    _cGlow.set(theme.pedestal.ring);

    // Smoothly fade comet out between g = 0.88 and g = 0.995 as it merges into the apex star
    const fadeIn = THREE.MathUtils.smoothstep(g, 0.0, 0.05);
    const fadeOut = 1.0 - THREE.MathUtils.smoothstep(g, 0.88, 0.995);
    const activeOpacity = isGrowing ? fadeIn * fadeOut : 0;

    if (headMeshRef.current && headMatRef.current) {
      headMeshRef.current.visible = activeOpacity > 0.004;
      if (headMeshRef.current.visible) {
        const headT = Math.min(1.0, g * 1.04);
        const angle = headT * Math.PI * 2 * 5.2;
        const coneR = Math.pow(Math.max(0, 1 - headT), 0.94) * (TREE_BASE_RADIUS * 0.97) + 0.06;
        const x = Math.cos(angle) * coneR;
        const y = TREE_BASE_Y + headT * TREE_HEIGHT;
        const z = Math.sin(angle) * coneR;

        headMeshRef.current.position.set(x, y, z);
        if (headMeshRef.current.parent) {
          headMeshRef.current.quaternion.copy(camera.quaternion);
          const parentQuat = headMeshRef.current.parent.getWorldQuaternion(_tmpQuat);
          headMeshRef.current.quaternion.premultiply(parentQuat.invert());
        }

        headMatRef.current.uniforms.uOpacity.value = activeOpacity;
        headMatRef.current.uniforms.uCoreColor.value.lerp(_cCore, blend);
        headMatRef.current.uniforms.uGlowColor.value.lerp(_cGlow, blend);

        if (cometLightRef.current) {
          cometLightRef.current.position.set(x, y, z);
          cometLightRef.current.intensity = activeOpacity * 3.4;
        }
      } else if (cometLightRef.current) {
        cometLightRef.current.intensity = 0;
      }
    }

    if (trailMatRef.current) {
      const u = trailMatRef.current.uniforms;
      u.uGrowth.value = g;
      u.uFade.value = isGrowing ? THREE.MathUtils.smoothstep(g, 0.0, 0.04) * (1.0 - THREE.MathUtils.smoothstep(g, 0.9, 0.998)) : 0;
      u.uTime.value = clock.getElapsedTime();
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uColorHead.value.lerp(_cCore, blend);
      u.uColorTail.value.lerp(_cGlow, blend);
    }
  });

  return (
    <group>
      {/* Ascending Billboarded Comet Star Head */}
      <mesh ref={headMeshRef} renderOrder={8}>
        <planeGeometry args={[2.1, 2.1]} />
        <shaderMaterial
          ref={headMatRef}
          vertexShader={headVertexShader}
          fragmentShader={headFragmentShader}
          uniforms={headUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* 220-Particle Shimmering Spiral Wake */}
      <points geometry={trailGeo} frustumCulled={false} renderOrder={7}>
        <shaderMaterial
          ref={trailMatRef}
          vertexShader={trailVertexShader}
          fragmentShader={trailFragmentShader}
          uniforms={trailUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* Dynamic Warm Light Illuminating Nearby Spiral Particles During Climb */}
      <pointLight ref={cometLightRef} color={theme.pedestal.ring} intensity={0} distance={7.5} decay={2} />
    </group>
  );
};
