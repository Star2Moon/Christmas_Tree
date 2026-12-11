import React, { useLayoutEffect, useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { getTreeRadiusAt, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

export type FestiveOrnamentKind = 'starLantern' | 'starCharm' | 'bell' | 'crystal';

interface OrnamentItem {
  chaosPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  colorSlot: number;
  coreSlot: number;
  speed: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  phase: number;
  baseYaw: number;
  tier: number;
}

interface OrnamentsProps {
  busRef: React.MutableRefObject<AnimationBus>;
  type: FestiveOrnamentKind;
  count: number;
  theme: TreeThemeConfig;
  isSoftwareGl: boolean;
}

const _dummy = new THREE.Object3D();
const _coreDummy = new THREE.Object3D();
const _haloDummy = new THREE.Object3D();
const _color = new THREE.Color();
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
// Exact floor height of the 30k champagne-gold ripple sea in IcePedestal.tsx
const FLOOR_Y = TREE_BASE_Y - 0.16;

/**
 * Merges an array of procedural Three.js sub-part geometries into one clean non-indexed BufferGeometry
 * with exact positions and vertex normals, disposing temporary part geometries immediately.
 */
const mergeProceduralParts = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
  const nonIndexed = parts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    if (!ni.getAttribute('normal')) {
      ni.computeVertexNormals();
    }
    g.dispose();
    return ni;
  });

  let totalVerts = 0;
  for (const g of nonIndexed) {
    totalVerts += g.getAttribute('position').count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const g of nonIndexed) {
    const posAttr = g.getAttribute('position');
    const normAttr = g.getAttribute('normal');
    for (let i = 0; i < posAttr.count; i++) {
      const dst = (offset + i) * 3;
      positions[dst] = posAttr.getX(i);
      positions[dst + 1] = posAttr.getY(i);
      positions[dst + 2] = posAttr.getZ(i);

      normals[dst] = normAttr.getX(i);
      normals[dst + 1] = normAttr.getY(i);
      normals[dst + 2] = normAttr.getZ(i);
    }
    offset += posAttr.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
};

/**
 * 1A. Minimalist Semi-Transparent Faceted Ice-Crystal Star Lantern Vessel
 * (Sleek hexagonal diamond-lotus prism floating lightly on the golden ripple star-sea)
 */
const buildStarLanternShellGeo = (): THREE.BufferGeometry => {
  const lowerFacet = new THREE.ConeGeometry(0.28, 0.22, 6);
  lowerFacet.rotateX(Math.PI);
  lowerFacet.translate(0, 0.15, 0);

  const midPrism = new THREE.CylinderGeometry(0.36, 0.28, 0.34, 6);
  midPrism.translate(0, 0.43, 0);

  const upperCrown = new THREE.ConeGeometry(0.36, 0.32, 6);
  upperCrown.translate(0, 0.76, 0);

  const finialGem = new THREE.OctahedronGeometry(0.065, 0);
  finialGem.translate(0, 0.96, 0);

  return mergeProceduralParts([lowerFacet, midPrism, upperCrown, finialGem]);
};

/**
 * 1B. Inner Breathing Warm-Champagne Micro-Star Core suspended inside the crystal lantern
 */
const buildStarLanternCoreGeo = (): THREE.BufferGeometry => {
  const vStar = new THREE.OctahedronGeometry(0.15, 0);
  vStar.scale(0.45, 1.35, 0.45);
  vStar.translate(0, 0.44, 0);

  const hStar = new THREE.OctahedronGeometry(0.15, 0);
  hStar.scale(1.25, 0.42, 0.42);
  hStar.translate(0, 0.44, 0);

  const zStar = new THREE.OctahedronGeometry(0.15, 0);
  zStar.scale(0.42, 0.42, 1.25);
  zStar.translate(0, 0.44, 0);

  return mergeProceduralParts([vStar, hStar, zStar]);
};

/**
 * 2. Multi-Part 3D Faceted 8-Point North-Star Charm with Top Suspension Bail
 */
const buildStarCharmGeo = (): THREE.BufferGeometry => {
  const vRay = new THREE.OctahedronGeometry(1, 0);
  vRay.scale(0.26, 1.0, 0.22);

  const hRay = new THREE.OctahedronGeometry(1, 0);
  hRay.scale(1.0, 0.26, 0.22);

  const dRay1 = new THREE.OctahedronGeometry(1, 0);
  dRay1.scale(0.66, 0.20, 0.17);
  dRay1.rotateZ(Math.PI / 4);

  const dRay2 = new THREE.OctahedronGeometry(1, 0);
  dRay2.scale(0.66, 0.20, 0.17);
  dRay2.rotateZ(-Math.PI / 4);

  const coreGem = new THREE.OctahedronGeometry(0.32, 0);

  const bail = new THREE.TorusGeometry(0.12, 0.028, 8, 16);
  bail.translate(0, 1.04, 0);

  return mergeProceduralParts([vRay, hRay, dRay1, dRay2, coreGem, bail]);
};

/**
 * 3. Multi-Part Lathe-Turned Flared Holiday Bell with Waist Ring, Clapper Bead & Crown Loop
 */
const buildHolidayBellGeo = (): THREE.BufferGeometry => {
  const profile = [
    new THREE.Vector2(0.001, 0.42),
    new THREE.Vector2(0.14, 0.40),
    new THREE.Vector2(0.26, 0.30),
    new THREE.Vector2(0.32, 0.12),
    new THREE.Vector2(0.36, -0.08),
    new THREE.Vector2(0.46, -0.26),
    new THREE.Vector2(0.54, -0.36),
    new THREE.Vector2(0.49, -0.38),
    new THREE.Vector2(0.33, -0.10),
    new THREE.Vector2(0.24, 0.24),
    new THREE.Vector2(0.001, 0.35),
  ];
  const dome = new THREE.LatheGeometry(profile, 22);

  const waistBand = new THREE.TorusGeometry(0.365, 0.026, 8, 22);
  waistBand.rotateX(Math.PI / 2);
  waistBand.translate(0, -0.08, 0);

  const clapper = new THREE.SphereGeometry(0.125, 12, 10);
  clapper.translate(0, -0.38, 0);

  const crownLoop = new THREE.TorusGeometry(0.115, 0.030, 8, 16);
  crownLoop.translate(0, 0.50, 0);

  const merged = mergeProceduralParts([dome, waistBand, clapper, crownLoop]);
  merged.translate(0, -0.38, 0);
  return merged;
};

/**
 * 4. Multi-Part Faceted Diamond-Ice Crystal Drop Finial
 */
const buildCrystalDropGeo = (): THREE.BufferGeometry => {
  const upperCone = new THREE.ConeGeometry(0.36, 0.68, 6);
  upperCone.translate(0, 0.34, 0);

  const lowerTeardrop = new THREE.ConeGeometry(0.36, 1.12, 6);
  lowerTeardrop.rotateX(Math.PI);
  lowerTeardrop.translate(0, -0.56, 0);

  const girdle = new THREE.OctahedronGeometry(0.39, 0);
  girdle.scale(1.0, 0.45, 1.0);

  const topBead = new THREE.OctahedronGeometry(0.12, 0);
  topBead.translate(0, 0.78, 0);

  return mergeProceduralParts([upperCone, lowerTeardrop, girdle, topBead]);
};

/**
 * Whisper-soft additive starlight pool beneath each base crystal star lantern
 */
const lanternHaloVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const lanternHaloFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float glow = exp(-d * d * 5.2) * smoothstep(1.0, 0.15, d) * uOpacity;
    if (glow < 0.004) discard;
    gl_FragColor = vec4(uColor, glow);
  }
`;

export const Ornaments: React.FC<OrnamentsProps> = ({
  busRef,
  type,
  count,
  theme,
  isSoftwareGl,
}) => {
  const primaryMeshRef = useRef<THREE.InstancedMesh>(null);
  const coreMeshRef = useRef<THREE.InstancedMesh>(null);
  const haloMeshRef = useRef<THREE.InstancedMesh>(null);
  const haloMatRef = useRef<THREE.ShaderMaterial>(null);

  const { primaryGeo, secondaryGeo, haloPlaneGeo } = useMemo(() => {
    if (type === 'starLantern') {
      const plane = new THREE.PlaneGeometry(1.45, 1.45);
      plane.rotateX(-Math.PI / 2);
      return {
        primaryGeo: buildStarLanternShellGeo(),
        secondaryGeo: buildStarLanternCoreGeo(),
        haloPlaneGeo: plane,
      };
    }
    if (type === 'starCharm') {
      return {
        primaryGeo: buildStarCharmGeo(),
        secondaryGeo: null,
        haloPlaneGeo: null,
      };
    }
    if (type === 'bell') {
      return {
        primaryGeo: buildHolidayBellGeo(),
        secondaryGeo: null,
        haloPlaneGeo: null,
      };
    }
    return {
      primaryGeo: buildCrystalDropGeo(),
      secondaryGeo: null,
      haloPlaneGeo: null,
    };
  }, [type]);

  useEffect(() => {
    return () => {
      primaryGeo.dispose();
      secondaryGeo?.dispose();
      haloPlaneGeo?.dispose();
    };
  }, [primaryGeo, secondaryGeo, haloPlaneGeo]);

  const items = useMemo<OrnamentItem[]>(() => {
    const list: OrnamentItem[] = [];

    for (let i = 0; i < count; i++) {
      // Expansive 3D starry nebula scatter orbit when palm opens
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = 9.6 + Math.random() * 11.5;
      const chaosPos = new THREE.Vector3(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.sin(phi) * Math.sin(theta) * 0.82 + 0.75,
        r * Math.cos(phi)
      );

      if (type === 'starLantern') {
        // Poetic, airy golden-angle constellation of minimalist crystal star lanterns around the tree root
        const frac = (i + 0.5) / count;
        const angle = i * GOLDEN_ANGLE + 0.38 + (Math.random() - 0.5) * 0.18;
        const ringRadius = 2.55 + Math.pow(frac, 0.85) * 2.75 + (Math.random() - 0.5) * 0.25;

        // Delicate miniature proportions (0.36 .. 0.54) so they gleam like crystal dew drops on the star-sea
        const s = 0.36 + (i % 3) * 0.065 + Math.random() * 0.05;
        const tallMul = 0.92 + (i % 2) * 0.22;

        const targetPos = new THREE.Vector3(
          Math.cos(angle) * ringRadius,
          FLOOR_Y + 0.03,
          Math.sin(angle) * ringRadius
        );

        list.push({
          chaosPos,
          targetPos,
          colorSlot: i,
          coreSlot: i + 1,
          speed: 0.45 + Math.random() * 0.45,
          scaleX: s,
          scaleY: s * tallMul,
          scaleZ: s,
          phase: Math.random() * Math.PI * 2,
          baseYaw: angle,
          tier: 0.015 + frac * 0.075,
        });
        continue;
      }

      // Floating miniature 3D Starbursts, Holiday Bells & Faceted Ice-Crystal Drops around the tree canopy
      const frac = (i + 0.5) / count;
      const yMin = 0.07;
      const yMax = 0.91;
      const areaT = 1 - Math.sqrt(1 - frac * 0.93);
      const yNorm = yMin + areaT * (yMax - yMin);

      const angleOffset =
        type === 'starCharm' ? 0.85 : type === 'bell' ? 2.15 : 3.65;
      const angle = i * GOLDEN_ANGLE + angleOffset + (Math.random() - 0.5) * 0.16;
      const coneSurfaceR = getTreeRadiusAt(yNorm, angle);

      const haloFactor =
        type === 'starCharm'
          ? 1.02 + Math.random() * 0.16
          : type === 'bell'
            ? 0.97 + Math.random() * 0.12
            : 0.95 + Math.random() * 0.17;
      const rad = coneSurfaceR * haloFactor + 0.12;

      const targetPos = new THREE.Vector3(
        Math.cos(angle) * rad,
        TREE_BASE_Y + yNorm * TREE_HEIGHT,
        Math.sin(angle) * rad
      );

      const baseScale =
        type === 'starCharm' ? 0.185 : type === 'bell' ? 0.215 : 0.175;
      const s = baseScale * (0.82 + Math.random() * 0.34) * (1.0 - yNorm * 0.22);

      list.push({
        chaosPos,
        targetPos,
        colorSlot: i,
        coreSlot: i,
        speed: 0.42 + Math.random() * 0.54,
        scaleX: s,
        scaleY: s,
        scaleZ: s,
        phase: Math.random() * Math.PI * 2,
        baseYaw: angle,
        tier: yNorm,
      });
    }
    return list;
  }, [count, type]);

  const haloUniforms = useMemo(
    () => ({
      uColor: { value: new THREE.Color(theme.pedestal.ring) },
      uOpacity: { value: 0.16 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useLayoutEffect(() => {
    const mesh = primaryMeshRef.current;
    if (!mesh) return;

    const palette =
      type === 'starLantern' || type === 'crystal'
        ? theme.ornaments.crystalPalette
        : theme.ornaments.baublePalette;

    for (let i = 0; i < items.length; i++) {
      _color.set(palette[items[i].colorSlot % palette.length]);
      if (type === 'starLantern') {
        _color.lerp(new THREE.Color(theme.foliage.frost), 0.45);
      } else if (type === 'starCharm') {
        _color.lerp(new THREE.Color(theme.star.crystal), 0.55);
      } else if (type === 'bell') {
        _color.lerp(new THREE.Color(theme.ribbon.secondary), 0.68);
      }
      mesh.setColorAt(i, _color);
    }
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }

    // Tint inner breathing starlight cores of base crystal lanterns with warm champagne & ivory starlight
    const cMesh = coreMeshRef.current;
    if (cMesh && type === 'starLantern') {
      const corePalette = [theme.star.core, theme.star.crystal, theme.pedestal.ring];
      for (let i = 0; i < items.length; i++) {
        _color.set(corePalette[items[i].coreSlot % corePalette.length]);
        // Subtle HDR glow just kissing Bloom (> 1.02) for a dreamy micro-lantern aura
        _color.multiplyScalar(1.14);
        cMesh.setColorAt(i, _color);
      }
      if (cMesh.instanceColor) {
        cMesh.instanceColor.needsUpdate = true;
      }
    }
  }, [items, theme, type]);

  useFrame(({ clock }) => {
    const mesh = primaryMeshRef.current;
    if (!mesh) return;

    const { growthProgress, progress, audioBass, audioMid, audioEnergy } = busRef.current;
    const t = clock.getElapsedTime();
    const growthHead = growthProgress * 1.08;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];

      const revealRaw = THREE.MathUtils.clamp((growthHead - (item.tier - 0.02)) / 0.11, 0, 1);
      const growthScale = 1 - Math.pow(1 - revealRaw, 3);

      const localP = Math.min(Math.max((progress - (1 - item.speed) * 0.25) / 0.75, 0), 1);
      const eased = 1 - Math.pow(1 - localP, 3);

      _dummy.position.lerpVectors(item.chaosPos, item.targetPos, eased);

      if (type === 'starLantern') {
        // Gentle weightless levitation ripple on the golden star-sea; drifts like sky lanterns in nebula mode
        const seaBreath = Math.sin(t * 1.25 + item.phase) * 0.042 + (1 - eased) * Math.sin(t * 0.8 + item.phase) * 0.2;
        _dummy.position.y += seaBreath;

        _dummy.rotation.set(
          Math.sin(t * 0.7 + item.phase) * 0.04 + (1 - eased) * 0.25,
          item.baseYaw + t * 0.22,
          Math.cos(t * 0.65 + item.phase) * 0.04
        );

        const sMul = (0.65 + 0.35 * eased) * growthScale;
        _dummy.scale.set(item.scaleX * sMul, item.scaleY * sMul, item.scaleZ * sMul);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);

        if (coreMeshRef.current) {
          const coreBreath =
            0.84 + 0.20 * Math.sin(t * 2.3 + item.phase * 2.0) + audioEnergy * 0.22 + audioBass * 0.12;
          _coreDummy.position.copy(_dummy.position);
          _coreDummy.rotation.set(0, -t * 0.85 + item.phase, 0);
          _coreDummy.scale.set(
            item.scaleX * sMul * coreBreath,
            item.scaleY * sMul * coreBreath,
            item.scaleZ * sMul * coreBreath
          );
          _coreDummy.updateMatrix();
          coreMeshRef.current.setMatrixAt(i, _coreDummy.matrix);
        }

        if (haloMeshRef.current) {
          _haloDummy.position.set(item.targetPos.x, FLOOR_Y + 0.012, item.targetPos.z);
          _haloDummy.rotation.set(0, 0, 0);
          const haloPulse = 1 + 0.12 * Math.sin(t * 2.1 + item.phase) + audioBass * 0.14;
          const hScale = item.scaleX * 1.85 * eased * growthScale * haloPulse;
          _haloDummy.scale.set(hScale, 1, hScale);
          _haloDummy.updateMatrix();
          haloMeshRef.current.setMatrixAt(i, _haloDummy.matrix);
        }
      } else if (type === 'bell') {
        _dummy.position.y += Math.sin(t * 1.15 + item.phase) * 0.045;
        const swingAmp = 0.13 + audioMid * 0.14;
        const pendulumZ = Math.sin(t * 2.15 + item.phase) * swingAmp;
        const pendulumX = Math.cos(t * 1.65 + item.phase * 1.3) * (swingAmp * 0.55);

        _dummy.rotation.set(
          pendulumX + (1 - eased) * t * 0.4,
          item.baseYaw + Math.sin(t * 0.4 + item.phase) * 0.25,
          pendulumZ
        );
        const sMul = (0.64 + 0.36 * eased) * growthScale * (1 + audioBass * 0.05);
        _dummy.scale.set(item.scaleX * sMul, item.scaleY * sMul, item.scaleZ * sMul);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      } else if (type === 'starCharm') {
        _dummy.position.y += Math.sin(t * 1.3 + item.phase) * 0.055;
        const twinklePulse = 1 + 0.09 * Math.sin(t * 2.8 + item.phase * 3.0) + audioMid * 0.07;
        _dummy.rotation.set(
          Math.sin(t * 0.7 + item.phase) * 0.18,
          t * 0.65 + item.phase,
          Math.cos(t * 0.8 + item.phase) * 0.14
        );
        const sMul = (0.65 + 0.35 * eased) * growthScale * twinklePulse;
        _dummy.scale.set(item.scaleX * sMul, item.scaleY * sMul, item.scaleZ * sMul);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      } else {
        _dummy.position.y += Math.sin(t * 1.05 + item.phase) * 0.048;
        _dummy.rotation.set(
          Math.sin(t * 0.6 + item.phase) * 0.10 + (1 - eased) * t * 0.35,
          t * 0.48 + item.phase,
          Math.cos(t * 0.65 + item.phase) * 0.10
        );
        const sMul = (0.62 + 0.38 * eased) * growthScale;
        _dummy.scale.set(item.scaleX * sMul, item.scaleY * sMul, item.scaleZ * sMul);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      }
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (coreMeshRef.current) {
      coreMeshRef.current.instanceMatrix.needsUpdate = true;
    }
    if (haloMeshRef.current) {
      haloMeshRef.current.instanceMatrix.needsUpdate = true;
    }
    if (haloMatRef.current) {
      _color.set(theme.pedestal.ring);
      haloMatRef.current.uniforms.uColor.value.lerp(_color, 0.12);
      haloMatRef.current.uniforms.uOpacity.value =
        (0.15 + audioEnergy * 0.06) *
        THREE.MathUtils.clamp(progress, 0, 1) *
        THREE.MathUtils.clamp(growthProgress * 2.5, 0, 1);
    }
  });

  return (
    <group>
      {/* Primary Instanced Geometry (Translucent Crystal Star Lantern | 8-Point Star | Golden Bell | Faceted Ice Crystal) */}
      <instancedMesh
        ref={primaryMeshRef}
        args={[primaryGeo, undefined, count]}
        frustumCulled={false}
        renderOrder={type === 'starLantern' ? 3 : 2}
      >
        {type === 'starLantern' && (
          <meshPhysicalMaterial
            roughness={0.08}
            metalness={0.06}
            clearcoat={1.0}
            clearcoatRoughness={0.06}
            iridescence={0.48}
            iridescenceIOR={1.36}
            transmission={isSoftwareGl ? 0 : 0.86}
            thickness={0.55}
            ior={1.52}
            emissive={theme.foliage.frost}
            emissiveIntensity={0.12}
            envMapIntensity={1.15}
            transparent
            opacity={isSoftwareGl ? 0.34 : 0.56}
            depthWrite={false}
          />
        )}

        {type === 'starCharm' && (
          <meshPhysicalMaterial
            roughness={0.16}
            metalness={0.88}
            clearcoat={0.75}
            clearcoatRoughness={0.14}
            emissive={theme.star.crystal}
            emissiveIntensity={0.32}
            envMapIntensity={1.35}
          />
        )}

        {type === 'bell' && (
          <meshPhysicalMaterial
            roughness={0.20}
            metalness={0.90}
            clearcoat={0.65}
            clearcoatRoughness={0.18}
            emissive={theme.ribbon.secondary}
            emissiveIntensity={0.18}
            envMapIntensity={1.25}
          />
        )}

        {type === 'crystal' && (
          <meshPhysicalMaterial
            roughness={0.09}
            metalness={0.10}
            clearcoat={1.0}
            clearcoatRoughness={0.08}
            iridescence={0.46}
            iridescenceIOR={1.38}
            transmission={isSoftwareGl ? 0 : 0.68}
            thickness={0.85}
            ior={1.62}
            emissive={theme.foliage.frost}
            emissiveIntensity={0.14}
            envMapIntensity={1.2}
            transparent={isSoftwareGl}
            opacity={isSoftwareGl ? 0.78 : 1}
          />
        )}
      </instancedMesh>

      {/* Inner Breathing Warm-Champagne Starlight Core inside each Base Crystal Star Lantern */}
      {type === 'starLantern' && secondaryGeo && (
        <instancedMesh
          ref={coreMeshRef}
          args={[secondaryGeo, undefined, count]}
          frustumCulled={false}
          renderOrder={2}
        >
          <meshBasicMaterial
            toneMapped={false}
            transparent
            opacity={0.92}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </instancedMesh>
      )}

      {/* Whisper-Soft Additive Warm Starlight Ripple Pool beneath each Base Crystal Star Lantern */}
      {type === 'starLantern' && haloPlaneGeo && (
        <instancedMesh
          ref={haloMeshRef}
          args={[haloPlaneGeo, undefined, count]}
          frustumCulled={false}
          renderOrder={1}
        >
          <shaderMaterial
            ref={haloMatRef}
            vertexShader={lanternHaloVertexShader}
            fragmentShader={lanternHaloFragmentShader}
            uniforms={haloUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </instancedMesh>
      )}
    </group>
  );
};
