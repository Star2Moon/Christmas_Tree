import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_Y } from '../utils/geometry';

// --- 1. Stadium Pink Lightstick Sea (万人粉色应援灯海) ---
const lightstickVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uAudioBass;
  uniform float uAudioEnergy;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;

  attribute float aPhase;
  attribute float aScale;
  attribute float aColorSlot;
  attribute float aAngle;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;

    // Synchronized concert crowd wave swaying left-to-right like real stadium lightsticks!
    float sway = sin(uTime * 2.25 + aAngle * 2.0 + length(pos.xz) * 0.18 + aPhase * 0.35);
    float swayAmp = 0.24 + uAudioBass * 0.28;
    pos.x += cos(aAngle) * sway * swayAmp;
    pos.z -= sin(aAngle) * sway * swayAmp;
    pos.y += abs(sway) * (0.16 + uAudioBass * 0.26);

    // Select warm pink / sakura / ice-blue accent glow
    vec3 col = uColorA;
    if (aColorSlot > 1.5) col = uColorC;
    else if (aColorSlot > 0.5) col = uColorB;

    float pulse = 0.8 + 0.2 * sin(uTime * 1.9 + aPhase * 4.0) + uAudioEnergy * 0.28;
    vColor = col * (0.76 * pulse);

    // Smooth atmospheric falloff keeps foreground clean and distant stands creamy
    float dist = length(pos.xz);
    vAlpha = smoothstep(46.0, 15.0, dist) * (0.34 + 0.18 * pulse);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    gl_PointSize = clamp((34.0 * aScale) * uPixelRatio * (1.0 / max(2.2, -mvPos.z)), 2.0, 20.0);
  }
`;

const lightstickFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Creamy 50mm f/1.4 shallow-DOF cinema lens bokeh disc with delicate optical rim
    float disc = smoothstep(0.5, 0.34, d) * 0.58;
    float opticalRim = smoothstep(0.24, 0.39, d) * smoothstep(0.49, 0.39, d) * 0.26;
    float softCore = exp(-d * 5.2) * 0.42;
    float intensity = disc + opticalRim + softCore;
    vec3 finalCol = vColor + vec3(0.16, 0.14, 0.12) * softCore;

    gl_FragColor = vec4(finalCol, intensity * vAlpha);
  }
`;

// --- 2. Volumetric Concert Stage Spotlight Beams (舞台体积追光光柱) ---
const beamVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const beamFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;
  uniform float uOffset;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    // Ultra-soft misty cinema shaft edge falloff (zero hard geometry seams)
    vec3 viewDir = normalize(vViewPos);
    float edgeSoft = pow(abs(dot(viewDir, normalize(vNormalView))), 2.35);

    // Fade gently from ceiling source into dreamy mist
    float lengthFade = smoothstep(0.0, 0.46, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
    float shimmer = 0.86 + 0.14 * sin(uTime * 1.1 + uOffset + vUv.y * 4.0);

    float alpha = edgeSoft * lengthFade * uIntensity * shimmer;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uColor * (0.98 + uIntensity * 0.55), alpha);
  }
`;

interface ConcertArenaFXProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _lsA = new THREE.Color();
const _lsB = new THREE.Color();
const _lsC = new THREE.Color();
const _beamA = new THREE.Color();
const _beamB = new THREE.Color();

export const ConcertArenaFX: React.FC<ConcertArenaFXProps> = ({ busRef, theme }) => {
  const lightstickMatRef = useRef<THREE.ShaderMaterial>(null);
  const beamGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const beamMatRefs = useRef<Array<THREE.ShaderMaterial | null>>([]);

  // Generate 2,600 amphitheater stadium pink lightsticks encircling the stage
  const lightstickGeo = useMemo(() => {
    const count = 2600;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const scales = new Float32Array(count);
    const slots = new Float32Array(count);
    const angles = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      // Amphitheater tiers from r = 10.5m to 42m, gently rising into stadium stands
      const tierFrac = Math.pow(Math.random(), 0.72);
      const radius = 10.5 + tierFrac * 31.5;
      const angle = Math.random() * Math.PI * 2;

      // Bowl elevation rises smoothly in the outer stands
      const standY = TREE_BASE_Y - 0.55 + Math.pow(tierFrac, 1.55) * 7.8 + (Math.random() - 0.5) * 0.45;

      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = standY;
      positions[i * 3 + 2] = Math.sin(angle) * radius;

      phases[i] = Math.random() * Math.PI * 2;
      scales[i] = 0.65 + Math.random() * 0.95;
      angles[i] = angle;

      // 72% signature Romance Pink, 20% pale sakura/white, 8% electric ice-blue sparkle
      const roll = Math.random();
      slots[i] = roll < 0.72 ? 0 : roll < 0.92 ? 1 : 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setAttribute('aColorSlot', new THREE.BufferAttribute(slots, 1));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    return geo;
  }, []);

  const lightstickUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      uAudioBass: { value: 0 },
      uAudioEnergy: { value: 0 },
      uColorA: { value: new THREE.Color(theme.concert.lightstickPrimary) },
      uColorB: { value: new THREE.Color(theme.concert.lightstickSecondary) },
      uColorC: { value: new THREE.Color(theme.concert.lightstickAccent) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // 8 Volumetric Concert Spotlight Fixtures mounted around the upper stadium halo
  const beamConfigs = useMemo(() => {
    const count = 8;
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2 + Math.PI / 8;
      const r = 18.5;
      return {
        id: i,
        pos: [Math.cos(angle) * r, 19.5, Math.sin(angle) * r] as [number, number, number],
        baseYaw: -angle + Math.PI / 2,
        phase: i * 0.85,
        isSecondary: i % 2 === 1,
      };
    });
  }, []);

  const beamUniformList = useMemo(
    () =>
      beamConfigs.map((cfg) => ({
        uColor: {
          value: new THREE.Color(
            cfg.isSecondary ? theme.concert.beamSecondary : theme.concert.beamPrimary
          ),
        },
        uIntensity: { value: 0.16 },
        uTime: { value: 0 },
        uOffset: { value: cfg.phase },
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [beamConfigs]
  );

  useEffect(() => {
    return () => {
      lightstickGeo.dispose();
    };
  }, [lightstickGeo]);

  useFrame(({ clock, gl }, delta) => {
    const t = clock.getElapsedTime();
    const { audioBass, audioEnergy } = busRef.current;
    const blend = 1 - Math.exp(-4.5 * delta);

    // 1. Update Pink Lightstick Sea
    if (lightstickMatRef.current) {
      const u = lightstickMatRef.current.uniforms;
      u.uTime.value = t;
      u.uPixelRatio.value = gl.getPixelRatio();
      u.uAudioBass.value = audioBass;
      u.uAudioEnergy.value = audioEnergy;

      _lsA.set(theme.concert.lightstickPrimary);
      _lsB.set(theme.concert.lightstickSecondary);
      _lsC.set(theme.concert.lightstickAccent);
      u.uColorA.value.lerp(_lsA, blend);
      u.uColorB.value.lerp(_lsB, blend);
      u.uColorC.value.lerp(_lsC, blend);
    }

    // 2. Sweep Volumetric Concert Spotlights smoothly across stage & crystal tree
    _beamA.set(theme.concert.beamPrimary);
    _beamB.set(theme.concert.beamSecondary);

    beamConfigs.forEach((cfg, i) => {
      const grp = beamGroupRefs.current[i];
      if (grp) {
        // Slow, dignified editorial cinema beam sweep
        const tiltInward = 0.52 + Math.sin(t * 0.3 + cfg.phase) * 0.14;
        const swaySide = Math.cos(t * 0.25 + cfg.phase * 1.3) * 0.15;
        grp.rotation.set(0, cfg.baseYaw + swaySide, tiltInward);
      }

      const mat = beamMatRefs.current[i];
      if (mat) {
        mat.uniforms.uTime.value = t;
        mat.uniforms.uColor.value.lerp(cfg.isSecondary ? _beamB : _beamA, blend);
        mat.uniforms.uIntensity.value = 0.052 + audioEnergy * 0.048 + audioBass * 0.028;
      }
    });
  });

  return (
    <group>
      {/* 1. 2,600-Point Stadium Pink Lightstick Sea */}
      <points geometry={lightstickGeo} frustumCulled={false}>
        <shaderMaterial
          ref={lightstickMatRef}
          vertexShader={lightstickVertexShader}
          fragmentShader={lightstickFragmentShader}
          uniforms={lightstickUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* 2. 8 Sweeping Volumetric Concert Stage Spotlights */}
      {beamConfigs.map((cfg, i) => (
        <group
          key={cfg.id}
          position={cfg.pos}
          ref={(el) => {
            beamGroupRefs.current[i] = el;
          }}
        >
          {/* Shift cone down by half-height so rotation pivots cleanly at the ceiling fixture */}
          <mesh position={[0, -14, 0]} renderOrder={1}>
            <cylinderGeometry args={[0.25, 3.8, 28, 24, 1, true]} />
            <shaderMaterial
              ref={(el) => {
                beamMatRefs.current[i] = el;
              }}
              vertexShader={beamVertexShader}
              fragmentShader={beamFragmentShader}
              uniforms={beamUniformList[i]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
};
