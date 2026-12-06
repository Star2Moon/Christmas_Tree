import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { getTreeRadiusAt, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

type SuLongVariant = 'concert' | 'egg' | 'crown' | 'charm';

interface SuLongPlacement {
  id: string;
  variant: SuLongVariant;
  targetPos: THREE.Vector3;
  chaosPos: THREE.Vector3;
  targetYaw: number;
  scale: number;
  phase: number;
  isStageHero: boolean;
}

interface HeartParticle {
  mesh: THREE.Mesh | null;
  active: boolean;
  age: number;
  origin: THREE.Vector3;
  vel: THREE.Vector3;
  rotSpeed: number;
  scale: number;
}

const DAIS_TOP_Y = TREE_BASE_Y - 0.34;

/**
 * Creates a smooth cracked pearlescent eggshell cup for the iconic "破壳素龙" (Hatched-Egg SuLong).
 */
const createCrackedEggshellGeo = (): THREE.BufferGeometry => {
  const segR = 32;
  const segH = 12;
  const geo = new THREE.SphereGeometry(0.56, segR, segH, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.58);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    // Subtle scalloped zig-zag crack along the top open rim of the eggshell
    if (y > 0.04) {
      const angle = Math.atan2(z, x);
      const zig = Math.abs(((angle * 4.5) / Math.PI) % 2 - 1) * 0.14;
      pos.setY(i, y + zig);
    }
  }
  geo.computeVertexNormals();
  return geo;
};

/**
 * Creates a plump 3D pastel heart geometry for click-to-bounce affection bursts.
 */
const createHeartGeo = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(0, 0.04);
  s.bezierCurveTo(0, 0.14, -0.14, 0.16, -0.14, 0.04);
  s.bezierCurveTo(-0.14, -0.06, -0.03, -0.11, 0, -0.16);
  s.bezierCurveTo(0.03, -0.11, 0.14, -0.06, 0.14, 0.04);
  s.bezierCurveTo(0.14, 0.16, 0, 0.14, 0, 0.04);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
};

/**
 * Creates a tiny beveled 100,000-Volt lightning chest badge for the Hero Concert SuLong.
 */
const createMiniBoltGeo = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(0.03, 0.11);
  s.lineTo(-0.07, 0.01);
  s.lineTo(-0.01, 0.01);
  s.lineTo(-0.04, -0.11);
  s.lineTo(0.07, -0.01);
  s.lineTo(0.01, -0.01);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.02,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
};

interface SharedResources {
  bodyGeo: THREE.SphereGeometry;
  bellyGeo: THREE.SphereGeometry;
  headGeo: THREE.SphereGeometry;
  snoutGeo: THREE.SphereGeometry;
  eyeGeo: THREE.SphereGeometry;
  catchlightGeo: THREE.SphereGeometry;
  blushGeo: THREE.SphereGeometry;
  nostrilGeo: THREE.SphereGeometry;
  smileGeo: THREE.TorusGeometry;
  spineGeo: THREE.SphereGeometry;
  limbGeo: THREE.SphereGeometry;
  footPadGeo: THREE.SphereGeometry;
  tailSegGeo: THREE.SphereGeometry;
  eggGeo: THREE.BufferGeometry;
  boltGeo: THREE.BufferGeometry;
  heartGeo: THREE.BufferGeometry;
  claspGeo: THREE.TorusGeometry;
  wandStickGeo: THREE.CylinderGeometry;
  wandOrbGeo: THREE.OctahedronGeometry;
  crownBaseGeo: THREE.TorusGeometry;
  crownGemGeo: THREE.OctahedronGeometry;
  pinkPlushMat: THREE.MeshPhysicalMaterial;
  spinePlushMat: THREE.MeshPhysicalMaterial;
  creamPlushMat: THREE.MeshPhysicalMaterial;
  blushMat: THREE.MeshPhysicalMaterial;
  eyeMat: THREE.MeshPhysicalMaterial;
  catchlightMat: THREE.MeshBasicMaterial;
  nostrilMat: THREE.MeshStandardMaterial;
  goldMat: THREE.MeshStandardMaterial;
  eggMat: THREE.MeshPhysicalMaterial;
  wandGlowMat: THREE.MeshStandardMaterial;
  heartMat: THREE.MeshStandardMaterial;
}

interface SingleSuLongProps {
  placement: SuLongPlacement;
  busRef: React.MutableRefObject<AnimationBus>;
  res: SharedResources;
  onTriggerHearts: (worldPos: THREE.Vector3) => void;
}

const SingleSuLong: React.FC<SingleSuLongProps> = React.memo(
  ({ placement, busRef, res, onTriggerHearts }) => {
    const rootRef = useRef<THREE.Group>(null);
    const headRef = useRef<THREE.Group>(null);
    const leftArmRef = useRef<THREE.Group>(null);
    const rightArmRef = useRef<THREE.Group>(null);
    const hoveredRef = useRef(false);
    const hoverScaleRef = useRef(1);
    const bounceRef = useRef(0);

    useFrame(({ clock }, delta) => {
      const grp = rootRef.current;
      if (!grp) return;

      const t = clock.getElapsedTime();
      const { progress, audioBass, audioEnergy } = busRef.current;
      const eased = 1 - Math.pow(1 - progress, 3.2);

      // Smooth morph between cozy stage/bough home and orbiting galaxy constellation
      grp.position.lerpVectors(placement.chaosPos, placement.targetPos, eased);

      // Decay click-jump bounce smoothly
      if (bounceRef.current > 0.001) {
        bounceRef.current = Math.max(0, bounceRef.current - delta * 1.85);
      }
      const bounceArc = Math.sin(bounceRef.current * Math.PI) * 0.42 * placement.scale;

      // Gentle breathing bob + joyful music sway
      const musicBob = Math.abs(Math.sin(t * 2.4 + placement.phase)) * (0.03 + audioBass * 0.08) * placement.scale;
      const floatBob = (1 - eased) * Math.sin(t * 1.15 + placement.phase) * 0.22;
      grp.position.y += bounceArc + musicBob * eased + floatBob;

      // Smooth hover excitement scale
      const targetHover = hoveredRef.current ? 1.09 : 1.0;
      hoverScaleRef.current = THREE.MathUtils.damp(hoverScaleRef.current, targetHover, 9, delta);

      // Subtle squash-and-stretch during click bounce
      const squash = 1 + Math.sin(bounceRef.current * Math.PI * 2) * 0.06;
      const baseS = placement.scale * (0.78 + 0.22 * eased) * hoverScaleRef.current;
      grp.scale.set(baseS / Math.sqrt(squash), baseS * squash, baseS / Math.sqrt(squash));

      // Orientation: face viewer gracefully on stage/tree, float playfully in chaos
      const chaosYaw = Math.atan2(placement.chaosPos.x, placement.chaosPos.z) + Math.sin(t * 0.5 + placement.phase) * 0.35;
      const swayZ = Math.sin(t * 1.8 + placement.phase) * (0.045 + audioEnergy * 0.04 + bounceRef.current * 0.14);
      grp.rotation.set(
        (1 - eased) * Math.sin(t * 0.8 + placement.phase) * 0.2,
        THREE.MathUtils.lerp(chaosYaw, placement.targetYaw, eased),
        swayZ
      );

      // Expressive head tilt to the ballad tempo
      if (headRef.current) {
        headRef.current.rotation.z = Math.sin(t * 2.0 + placement.phase * 1.3) * (0.09 + audioEnergy * 0.07) + bounceRef.current * 0.12;
        headRef.current.rotation.x = Math.sin(t * 1.4 + placement.phase) * 0.05 - (hoveredRef.current ? 0.08 : 0);
      }

      // Stubby arms waving happily (concert SuLong waves its glowing pink wand!)
      if (leftArmRef.current) {
        leftArmRef.current.rotation.z = 0.42 + Math.sin(t * 2.6 + placement.phase) * (0.14 + audioBass * 0.22 + bounceRef.current * 0.4);
      }
      if (rightArmRef.current) {
        const wandWave = placement.variant === 'concert' ? 0.28 : 0.14;
        rightArmRef.current.rotation.z =
          -0.42 - Math.sin(t * 2.8 + placement.phase + 0.5) * (wandWave + audioBass * 0.32 + bounceRef.current * 0.45);
      }
    });

    const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoveredRef.current = true;
      document.body.style.cursor = 'pointer';
    };

    const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoveredRef.current = false;
      document.body.style.cursor = 'auto';
    };

    const handleClick = (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      bounceRef.current = 1.0;
      if (rootRef.current) {
        const origin = rootRef.current.position.clone();
        origin.y += 1.15 * placement.scale;
        onTriggerHearts(origin);
      }
    };

    const isEgg = placement.variant === 'egg';

    return (
      <group
        ref={rootRef}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        {/* 1. Chubby Pink Plush Torso */}
        <mesh
          geometry={res.bodyGeo}
          material={res.pinkPlushMat}
          position={[0, isEgg ? 0.54 : 0.48, 0]}
          scale={[1.04, 1.08, 0.98]}
        />

        {/* 2. Creamy-White Round Tummy Patch */}
        <mesh
          geometry={res.bellyGeo}
          material={res.creamPlushMat}
          position={[0, isEgg ? 0.52 : 0.45, 0.24]}
          scale={[0.96, 1.0, 0.62]}
        />

        {/* Concert SuLong's Champagne-Gold 100,000V Mini Lightning Badge on Tummy */}
        {placement.variant === 'concert' && (
          <mesh
            geometry={res.boltGeo}
            material={res.goldMat}
            position={[0, 0.56, 0.475]}
            rotation={[0, 0, -0.06]}
          />
        )}

        {/* 3. Expressive Dinosaur Head Sub-Group (tilts cutely to music) */}
        <group ref={headRef} position={[0, isEgg ? 0.92 : 0.86, 0.03]}>
          {/* Rounded Crown */}
          <mesh
            geometry={res.headGeo}
            material={res.pinkPlushMat}
            position={[0, 0.19, 0.02]}
            scale={[1.08, 0.96, 1.04]}
          />
          {/* Plump Dino Snout / Muzzle */}
          <mesh
            geometry={res.snoutGeo}
            material={res.pinkPlushMat}
            position={[0, 0.11, 0.34]}
            scale={[1.15, 0.8, 0.94]}
          />

          {/* Glossy Black-Bean Eyes + Twinkling White Catchlights */}
          <mesh
            geometry={res.eyeGeo}
            material={res.eyeMat}
            position={[-0.17, 0.24, 0.36]}
            scale={[1, 1.12, 0.72]}
          />
          <mesh
            geometry={res.catchlightGeo}
            material={res.catchlightMat}
            position={[-0.152, 0.264, 0.398]}
          />
          <mesh
            geometry={res.eyeGeo}
            material={res.eyeMat}
            position={[0.17, 0.24, 0.36]}
            scale={[1, 1.12, 0.72]}
          />
          <mesh
            geometry={res.catchlightGeo}
            material={res.catchlightMat}
            position={[0.188, 0.264, 0.398]}
          />

          {/* Rosy-Peach Cheek Blushes */}
          <mesh
            geometry={res.blushGeo}
            material={res.blushMat}
            position={[-0.27, 0.15, 0.31]}
            rotation={[0, -0.45, 0]}
            scale={[1.28, 0.72, 0.36]}
          />
          <mesh
            geometry={res.blushGeo}
            material={res.blushMat}
            position={[0.27, 0.15, 0.31]}
            rotation={[0, 0.45, 0]}
            scale={[1.28, 0.72, 0.36]}
          />

          {/* Tiny Cute Nostril Dimples */}
          <mesh geometry={res.nostrilGeo} material={res.nostrilMat} position={[-0.075, 0.18, 0.545]} />
          <mesh geometry={res.nostrilGeo} material={res.nostrilMat} position={[0.075, 0.18, 0.545]} />

          {/* Gentle Happy Smile */}
          <mesh
            geometry={res.smileGeo}
            material={res.nostrilMat}
            position={[0, 0.085, 0.54]}
            rotation={[0.2, 0, Math.PI]}
          />

          {/* Upper Head Soft Rounded Dorsal Spines */}
          <mesh
            geometry={res.spineGeo}
            material={res.spinePlushMat}
            position={[0, 0.54, -0.02]}
            scale={[0.62, 0.95, 0.95]}
          />
          <mesh
            geometry={res.spineGeo}
            material={res.spinePlushMat}
            position={[0, 0.44, -0.26]}
            rotation={[-0.65, 0, 0]}
            scale={[0.58, 0.92, 0.9]}
          />
          <mesh
            geometry={res.spineGeo}
            material={res.spinePlushMat}
            position={[0, 0.22, -0.39]}
            rotation={[-1.15, 0, 0]}
            scale={[0.54, 0.88, 0.86]}
          />

          {/* Crown SuLong's Mini Champagne-Gold Star Tiara */}
          {placement.variant === 'crown' && (
            <group position={[0, 0.56, 0.12]} rotation={[0.18, 0, 0]}>
              <mesh geometry={res.crownBaseGeo} material={res.goldMat} rotation={[Math.PI / 2, 0, 0]} />
              <mesh geometry={res.crownGemGeo} material={res.goldMat} position={[0, 0.09, 0.12]} scale={0.75} />
              <mesh geometry={res.crownGemGeo} material={res.goldMat} position={[-0.1, 0.07, 0.06]} scale={0.55} />
              <mesh geometry={res.crownGemGeo} material={res.goldMat} position={[0.1, 0.07, 0.06]} scale={0.55} />
            </group>
          )}

          {/* Mini Hanging Charm Clasp on Tree-Hanging SuLong Dolls */}
          {placement.variant === 'charm' && (
            <mesh
              geometry={res.claspGeo}
              material={res.goldMat}
              position={[0, 0.64, 0]}
            />
          )}
        </group>

        {/* 4. Stubby Waving Arms */}
        <group ref={leftArmRef} position={[-0.41, isEgg ? 0.68 : 0.62, 0.15]}>
          <mesh
            geometry={res.limbGeo}
            material={res.pinkPlushMat}
            position={[-0.08, -0.02, 0.06]}
            rotation={[0.35, 0, 0.55]}
            scale={[0.85, 1.32, 0.85]}
          />
        </group>

        <group ref={rightArmRef} position={[0.41, isEgg ? 0.68 : 0.62, 0.15]}>
          <mesh
            geometry={res.limbGeo}
            material={res.pinkPlushMat}
            position={[0.08, -0.02, 0.06]}
            rotation={[0.35, 0, -0.55]}
            scale={[0.85, 1.32, 0.85]}
          />
          {/* Hero Concert SuLong holds a mini glowing Romance City pink lightstick! */}
          {placement.variant === 'concert' && (
            <group position={[0.18, 0.08, 0.14]} rotation={[0.25, 0, -0.45]}>
              <mesh geometry={res.wandStickGeo} material={res.creamPlushMat} position={[0, 0.1, 0]} />
              <mesh geometry={res.wandOrbGeo} material={res.wandGlowMat} position={[0, 0.28, 0]} />
            </group>
          )}
        </group>

        {/* 5. Lower Back Spines + Chubby Curved Dinosaur Tail (or Cracked Eggshell Cup for 破壳素龙) */}
        {isEgg ? (
          <mesh
            geometry={res.eggGeo}
            material={res.eggMat}
            position={[0, 0.52, 0]}
          />
        ) : (
          <>
            {/* Chubby Sitting Feet with Cream Footpads */}
            <group position={[-0.25, 0.15, 0.26]} rotation={[0.18, 0.25, 0]}>
              <mesh geometry={res.limbGeo} material={res.pinkPlushMat} scale={[1.1, 0.92, 1.35]} />
              <mesh
                geometry={res.footPadGeo}
                material={res.creamPlushMat}
                position={[0, -0.01, 0.155]}
                scale={[0.92, 0.78, 0.35]}
              />
            </group>
            <group position={[0.25, 0.15, 0.26]} rotation={[0.18, -0.25, 0]}>
              <mesh geometry={res.limbGeo} material={res.pinkPlushMat} scale={[1.1, 0.92, 1.35]} />
              <mesh
                geometry={res.footPadGeo}
                material={res.creamPlushMat}
                position={[0, -0.01, 0.155]}
                scale={[0.92, 0.78, 0.35]}
              />
            </group>

            {/* Plump Tapered Tail + Tail Dorsal Spines */}
            <mesh
              geometry={res.tailSegGeo}
              material={res.pinkPlushMat}
              position={[0, 0.26, -0.43]}
              scale={[1.05, 0.95, 1.15]}
            />
            <mesh
              geometry={res.tailSegGeo}
              material={res.pinkPlushMat}
              position={[0, 0.29, -0.64]}
              scale={[0.74, 0.7, 0.9]}
            />
            <mesh
              geometry={res.tailSegGeo}
              material={res.pinkPlushMat}
              position={[0, 0.37, -0.8]}
              scale={[0.46, 0.45, 0.62]}
            />
            <mesh
              geometry={res.spineGeo}
              material={res.spinePlushMat}
              position={[0, 0.64, -0.46]}
              rotation={[-1.4, 0, 0]}
              scale={[0.56, 0.88, 0.86]}
            />
            <mesh
              geometry={res.spineGeo}
              material={res.spinePlushMat}
              position={[0, 0.44, -0.58]}
              rotation={[-0.95, 0, 0]}
              scale={[0.48, 0.78, 0.76]}
            />
          </>
        )}
      </group>
    );
  }
);

SingleSuLong.displayName = 'SingleSuLong';

interface SuLongDollsProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _tmpPlushCol = new THREE.Color();
const _tmpSpineCol = new THREE.Color();
const _tmpWandCol = new THREE.Color();

/**
 * Interactive 3D Silence Wang (汪苏泷) Official Concert Mascot "素龙" (SuLong) Plush Dolls:
 * - 3 Hero Stage Plush Dolls sitting around the Romance City dais (Concert Wand SuLong, 破壳素龙, Crown SuLong)
 * - 6 Mini Tree-Hanging SuLong Plush Charms nestled among the frosted-satin boughs
 * - Soft matte velvet-plush shading, music beat sway, chaos morph orbit, and click-to-jump 3D heart bursts
 */
export const SuLongDolls: React.FC<SuLongDollsProps> = ({ busRef, theme }) => {
  // Pool of 18 reusable floating 3D heart meshes (zero per-click React re-renders!)
  const heartPoolRef = useRef<HeartParticle[]>([]);

  const res = useMemo<SharedResources>(() => {
    return {
      bodyGeo: new THREE.SphereGeometry(0.45, 24, 20),
      bellyGeo: new THREE.SphereGeometry(0.35, 20, 16),
      headGeo: new THREE.SphereGeometry(0.39, 24, 20),
      snoutGeo: new THREE.SphereGeometry(0.22, 18, 14),
      eyeGeo: new THREE.SphereGeometry(0.056, 14, 12),
      catchlightGeo: new THREE.SphereGeometry(0.017, 10, 8),
      blushGeo: new THREE.SphereGeometry(0.076, 14, 10),
      nostrilGeo: new THREE.SphereGeometry(0.016, 8, 8),
      smileGeo: new THREE.TorusGeometry(0.058, 0.011, 8, 16, Math.PI * 0.82),
      spineGeo: new THREE.SphereGeometry(0.092, 12, 10),
      limbGeo: new THREE.SphereGeometry(0.145, 14, 12),
      footPadGeo: new THREE.SphereGeometry(0.11, 12, 10),
      tailSegGeo: new THREE.SphereGeometry(0.22, 14, 12),
      eggGeo: createCrackedEggshellGeo(),
      boltGeo: createMiniBoltGeo(),
      heartGeo: createHeartGeo(),
      claspGeo: new THREE.TorusGeometry(0.085, 0.018, 8, 18),
      wandStickGeo: new THREE.CylinderGeometry(0.022, 0.026, 0.24, 10),
      wandOrbGeo: new THREE.OctahedronGeometry(0.085, 1),
      crownBaseGeo: new THREE.TorusGeometry(0.125, 0.022, 8, 20),
      crownGemGeo: new THREE.OctahedronGeometry(0.055, 0),

      // Matte velvet-plush pastel pink — soft & cozy, matches frosted-satin tree with zero glare!
      pinkPlushMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#F8B4D0'),
        emissive: new THREE.Color('#6B2446'),
        emissiveIntensity: 0.12,
        roughness: 0.86,
        metalness: 0.0,
        sheen: 0.92,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color('#FFE8F2'),
        envMapIntensity: 0.32,
      }),
      spinePlushMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#F48AB8'),
        emissive: new THREE.Color('#5E1E3E'),
        emissiveIntensity: 0.14,
        roughness: 0.82,
        metalness: 0.0,
        sheen: 0.85,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color('#FFD6E8'),
        envMapIntensity: 0.34,
      }),
      creamPlushMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#FFF6FA'),
        emissive: new THREE.Color('#3D2234'),
        emissiveIntensity: 0.08,
        roughness: 0.88,
        metalness: 0.0,
        sheen: 0.75,
        sheenRoughness: 0.75,
        sheenColor: new THREE.Color('#FFFFFF'),
        envMapIntensity: 0.28,
      }),
      blushMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#FF7CA8'),
        emissive: new THREE.Color('#FF6B9D'),
        emissiveIntensity: 0.14,
        roughness: 0.9,
        metalness: 0.0,
        envMapIntensity: 0.2,
      }),
      eyeMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#1A1020'),
        roughness: 0.16,
        metalness: 0.05,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
        envMapIntensity: 0.6,
      }),
      catchlightMat: new THREE.MeshBasicMaterial({ color: '#FFFFFF' }),
      nostrilMat: new THREE.MeshStandardMaterial({ color: '#9E4B72', roughness: 0.7 }),
      goldMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color('#F5DFB0'),
        emissive: new THREE.Color('#D9AF62'),
        emissiveIntensity: 0.25,
        metalness: 0.72,
        roughness: 0.28,
        envMapIntensity: 0.75,
      }),
      eggMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#FFF8F4'),
        emissive: new THREE.Color('#472A3E'),
        emissiveIntensity: 0.08,
        roughness: 0.38,
        metalness: 0.06,
        clearcoat: 0.38,
        clearcoatRoughness: 0.28,
        side: THREE.DoubleSide,
        envMapIntensity: 0.55,
      }),
      wandGlowMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color('#FBCFE8'),
        emissive: new THREE.Color('#F472B6'),
        emissiveIntensity: 0.85,
        roughness: 0.25,
      }),
      heartMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color('#FF9AC2'),
        emissive: new THREE.Color('#F472B6'),
        emissiveIntensity: 0.45,
        roughness: 0.38,
        transparent: true,
        opacity: 0.92,
      }),
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(res).forEach((item) => {
        if ('dispose' in item && typeof item.dispose === 'function') {
          item.dispose();
        }
      });
    };
  }, [res]);

  const placements = useMemo<SuLongPlacement[]>(() => {
    const list: SuLongPlacement[] = [];

    // 1. Hero Stage SuLong #1 — Front-Right Concert Lightstick SuLong (~1.38m tall, facing camera)
    const rHero1 = 4.45;
    const angHero1 = 1.04;
    list.push({
      id: 'sulong-hero-concert',
      variant: 'concert',
      targetPos: new THREE.Vector3(Math.cos(angHero1) * rHero1, DAIS_TOP_Y + 0.02, Math.sin(angHero1) * rHero1),
      chaosPos: new THREE.Vector3(5.8, -0.9, 6.8),
      targetYaw: Math.atan2(Math.cos(angHero1), Math.sin(angHero1)) - 0.14,
      scale: 0.96,
      phase: 0.4,
      isStageHero: true,
    });

    // 2. Hero Stage SuLong #2 — Front-Left 破壳素龙 (Hatched-Egg SuLong, facing camera)
    const rHero2 = 4.65;
    const angHero2 = 2.12;
    list.push({
      id: 'sulong-hero-egg',
      variant: 'egg',
      targetPos: new THREE.Vector3(Math.cos(angHero2) * rHero2, DAIS_TOP_Y + 0.02, Math.sin(angHero2) * rHero2),
      chaosPos: new THREE.Vector3(-5.8, -0.5, 6.6),
      targetYaw: Math.atan2(Math.cos(angHero2), Math.sin(angHero2)) + 0.14,
      scale: 0.84,
      phase: 1.9,
      isStageHero: true,
    });

    // 3. Hero Stage SuLong #3 — Back Crown SuLong (delights 360° orbiters!)
    const rHero3 = 4.55;
    const angHero3 = -1.52;
    list.push({
      id: 'sulong-hero-crown',
      variant: 'crown',
      targetPos: new THREE.Vector3(Math.cos(angHero3) * rHero3, DAIS_TOP_Y + 0.02, Math.sin(angHero3) * rHero3),
      chaosPos: new THREE.Vector3(1.2, -1.4, -7.8),
      targetYaw: Math.atan2(Math.cos(angHero3), Math.sin(angHero3)),
      scale: 0.82,
      phase: 3.5,
      isStageHero: true,
    });

    // 4. 6 Adorable Mini Tree-Hanging SuLong Plush Charms nestled on the outer satin boughs
    const charmCount = 6;
    for (let i = 0; i < charmCount; i++) {
      const yNorm = 0.2 + (i / (charmCount - 1)) * 0.56;
      const angle = i * ((Math.PI * 2) / charmCount) + 0.95;
      const surfR = getTreeRadiusAt(yNorm, angle) + 0.26;
      const y = TREE_BASE_Y + yNorm * TREE_HEIGHT;

      const targetPos = new THREE.Vector3(Math.cos(angle) * surfR, y, Math.sin(angle) * surfR);
      const chaosR = 8.4 + (i % 3) * 1.4;
      const chaosAngle = angle + 0.6;
      const chaosPos = new THREE.Vector3(
        Math.cos(chaosAngle) * chaosR,
        (i - 2.5) * 1.65 + 1.2,
        Math.sin(chaosAngle) * chaosR
      );

      list.push({
        id: `sulong-charm-${i}`,
        variant: 'charm',
        targetPos,
        chaosPos,
        targetYaw: Math.atan2(targetPos.x, targetPos.z),
        scale: 0.36,
        phase: 0.8 + i * 1.15,
        isStageHero: false,
      });
    }

    return list;
  }, []);

  // Initialize reusable 18-heart particle pool
  useMemo(() => {
    if (heartPoolRef.current.length === 0) {
      heartPoolRef.current = Array.from({ length: 18 }, () => ({
        mesh: null,
        active: false,
        age: 1,
        origin: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rotSpeed: 1,
        scale: 1,
      }));
    }
  }, []);

  const handleTriggerHearts = useMemo(
    () => (originWorld: THREE.Vector3) => {
      const pool = heartPoolRef.current;
      let spawned = 0;
      for (let i = 0; i < pool.length && spawned < 6; i++) {
        const p = pool[i];
        if (!p.active || p.age > 0.85) {
          p.active = true;
          p.age = 0;
          p.origin.copy(originWorld);
          const ang = (spawned / 6) * Math.PI * 2 + Math.random() * 0.5;
          const spread = 0.65 + Math.random() * 0.55;
          p.vel.set(Math.cos(ang) * spread, 1.35 + Math.random() * 0.65, Math.sin(ang) * spread);
          p.rotSpeed = (Math.random() - 0.5) * 3.2;
          p.scale = 0.72 + Math.random() * 0.48;
          spawned++;
        }
      }
    },
    []
  );

  useFrame((_, delta) => {
    const blend = 1 - Math.exp(-4.0 * delta);
    const { audioBass, audioEnergy } = busRef.current;

    // Keep SuLong signature pastel pink in every theme, with subtle ambient harmony
    const plushHex = theme.id === 'frozen' ? '#F8C4DA' : '#F8B4D0';
    const spineHex = theme.id === 'volt' ? '#F472B6' : '#F28BB8';
    _tmpPlushCol.set(plushHex);
    _tmpSpineCol.set(spineHex);
    _tmpWandCol.set(theme.concert.lightstickPrimary);

    res.pinkPlushMat.color.lerp(_tmpPlushCol, blend);
    res.spinePlushMat.color.lerp(_tmpSpineCol, blend);
    res.wandGlowMat.emissive.lerp(_tmpWandCol, blend);
    res.wandGlowMat.emissiveIntensity = 0.68 + audioBass * 0.65 + audioEnergy * 0.35;

    // Update active floating heart burst particles (zero allocations)
    const pool = heartPoolRef.current;
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.mesh) continue;
      if (!p.active) {
        p.mesh.visible = false;
        continue;
      }

      p.age += delta * 0.72;
      if (p.age >= 1) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      p.mesh.visible = true;
      const t = p.age;
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      p.mesh.position.set(
        p.origin.x + p.vel.x * easeOut,
        p.origin.y + p.vel.y * easeOut - 0.15 * t * t,
        p.origin.z + p.vel.z * easeOut
      );
      p.mesh.rotation.y += p.rotSpeed * delta;
      const s = p.scale * Math.sin(t * Math.PI);
      p.mesh.scale.setScalar(Math.max(0.001, s));
    }
  });

  return (
    <group>
      {placements.map((placement) => (
        <SingleSuLong
          key={placement.id}
          placement={placement}
          busRef={busRef}
          res={res}
          onTriggerHearts={handleTriggerHearts}
        />
      ))}

      {/* Reusable 3D Pastel Heart Burst Pool (renders in world-relative group space) */}
      {heartPoolRef.current.map((_, idx) => (
        <mesh
          key={`heart-${idx}`}
          geometry={res.heartGeo}
          material={res.heartMat}
          visible={false}
          ref={(el) => {
            if (heartPoolRef.current[idx]) {
              heartPoolRef.current[idx].mesh = el;
            }
          }}
        />
      ))}
    </group>
  );
};
