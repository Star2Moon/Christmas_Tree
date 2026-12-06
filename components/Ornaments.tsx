import React, { useLayoutEffect, useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { getTreeRadiusAt, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

interface OrnamentItem {
  chaosPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  colorSlot: number;
  speed: number;
  scale: number;
  scaleY: number;
  phase: number;
  baseYaw: number;
}

interface OrnamentsProps {
  busRef: React.MutableRefObject<AnimationBus>;
  type: 'crystal' | 'bauble' | 'box' | 'light';
  count: number;
  theme: TreeThemeConfig;
  isSoftwareGl: boolean;
}

// Reusable module-scope math objects (zero GC per frame)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const DAIS_TOP_Y = TREE_BASE_Y - 0.34;

export const Ornaments: React.FC<OrnamentsProps> = ({
  busRef,
  type,
  count,
  theme,
  isSoftwareGl,
}) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const items = useMemo<OrnamentItem[]>(() => {
    const list: OrnamentItem[] = [];

    for (let i = 0; i < count; i++) {
      // Chaos position in wide shimmering nebula
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = 10 + Math.random() * 11;
      const chaosPos = new THREE.Vector3(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.sin(phi) * Math.sin(theta) * 0.85 + 0.8,
        r * Math.cos(phi)
      );

      if (type === 'box') {
        // Grounded couture gift boxes arranged cleanly on the circular stage dais around the tree base
        // Leave clear hero pockets around front-right (1.04) and front-left (2.12) for SuLong plush dolls
        const rawAngle = (i / count) * Math.PI * 2 + 0.18 + (i % 2) * 0.08;
        const normAngle = Math.atan2(Math.sin(rawAngle), Math.cos(rawAngle));
        const nearFrontRight = Math.abs(normAngle - 1.04) < 0.28;
        const nearFrontLeft = Math.abs(normAngle - 2.12) < 0.28;
        const angle = nearFrontRight
          ? normAngle - 0.34
          : nearFrontLeft
            ? normAngle + 0.34
            : rawAngle;

        const ringRadius = 3.05 + (i % 3) * 0.68 + Math.sin(i * 2.3) * 0.22;
        const boxW = 0.42 + (i % 4) * 0.09;
        const boxH = boxW * (0.76 + (i % 3) * 0.16);

        const targetPos = new THREE.Vector3(
          Math.cos(angle) * ringRadius,
          DAIS_TOP_Y + boxH * 0.5,
          Math.sin(angle) * ringRadius
        );

        list.push({
          chaosPos,
          targetPos,
          colorSlot: i,
          speed: 0.42 + Math.random() * 0.5,
          scale: boxW,
          scaleY: boxH,
          phase: Math.random() * Math.PI * 2,
          baseYaw: angle + ((i % 5) - 2) * 0.22,
        });
        continue;
      }

      // Well-spaced Fibonacci spiral placement for crystals, baubles & warm fairy lights
      const frac = (i + 0.5) / count;
      const yMin = type === 'light' ? 0.05 : 0.08;
      const yMax = type === 'light' ? 0.94 : 0.9;
      const areaT = 1 - Math.sqrt(1 - frac * 0.94);
      const yNorm = yMin + areaT * (yMax - yMin);

      const angleOffset = type === 'crystal' ? 1.1 : type === 'bauble' ? 2.4 : 0.3;
      const angle = i * GOLDEN_ANGLE + angleOffset + (Math.random() - 0.5) * 0.18;
      const maxR = getTreeRadiusAt(yNorm, angle);

      const radialMin = type === 'light' ? 0.85 : type === 'crystal' ? 0.84 : 0.78;
      const radialMax = type === 'light' ? 1.01 : type === 'crystal' ? 0.99 : 0.94;
      const rad = maxR * (radialMin + Math.random() * (radialMax - radialMin));

      const targetPos = new THREE.Vector3(
        Math.cos(angle) * rad,
        TREE_BASE_Y + yNorm * TREE_HEIGHT,
        Math.sin(angle) * rad
      );

      const baseScale = type === 'crystal' ? 0.2 : type === 'bauble' ? 0.22 : 0.06;

      list.push({
        chaosPos,
        targetPos,
        colorSlot: i,
        speed: 0.38 + Math.random() * 0.58,
        scale: baseScale * (0.86 + Math.random() * 0.28),
        scaleY: 1,
        phase: Math.random() * Math.PI * 2,
        baseYaw: angle,
      });
    }
    return list;
  }, [count, type]);

  // Re-tint instances cleanly whenever the active theme changes
  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const palette =
      type === 'crystal'
        ? theme.ornaments.crystalPalette
        : type === 'bauble'
          ? theme.ornaments.baublePalette
          : type === 'box'
            ? theme.ornaments.boxPalette
            : theme.ornaments.lightPalette;

    for (let i = 0; i < items.length; i++) {
      _color.set(palette[items[i].colorSlot % palette.length]);
      // Soft champagne fairy-light warmth without harsh Bloom blowout
      if (type === 'light') {
        _color.multiplyScalar(1.06);
      }
      mesh.setColorAt(i, _color);
    }
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, [items, theme, type]);

  useFrame(({ clock }) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const progress = busRef.current.progress;
    const t = clock.getElapsedTime();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const localP = Math.min(Math.max((progress - (1 - item.speed) * 0.26) / 0.74, 0), 1);
      const eased = 1 - Math.pow(1 - localP, 3);

      _dummy.position.lerpVectors(item.chaosPos, item.targetPos, eased);

      if (type === 'box') {
        // Grounded firmly on the circular stage when formed; floats gently when unleashed
        const floatY = (1 - eased) * Math.sin(t * 0.8 + item.phase) * 0.14;
        _dummy.position.y += floatY;
        _dummy.rotation.set(
          (1 - eased) * (t * 0.45 + item.phase),
          item.baseYaw + (1 - eased) * t * 0.7,
          (1 - eased) * 0.35
        );
        const sMul = 0.6 + 0.4 * eased;
        _dummy.scale.set(item.scale * sMul, item.scaleY * sMul, item.scale * sMul);
      } else if (type === 'crystal') {
        _dummy.position.y += Math.sin(t * 0.85 + item.phase) * 0.03;
        _dummy.rotation.set(
          (1 - eased) * (t * 0.45 + item.phase),
          t * 0.2 + item.phase,
          (1 - eased) * (t * 0.35)
        );
        const s = item.scale * (0.58 + 0.42 * eased);
        _dummy.scale.set(s * 0.62, s * 1.48, s * 0.62);
      } else if (type === 'light') {
        _dummy.position.y += Math.sin(t * 0.8 + item.phase) * 0.02;
        const twinkle = 0.84 + 0.16 * Math.sin(t * (0.7 + item.speed * 0.5) + item.phase);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(item.scale * twinkle * (0.65 + 0.35 * eased));
      } else {
        // Satin pearl baubles
        _dummy.position.y += Math.sin(t * 0.85 + item.phase) * 0.022;
        _dummy.rotation.set(0, t * 0.18 + item.phase, 0);
        _dummy.scale.setScalar(item.scale * (0.58 + 0.42 * eased));
      }

      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} frustumCulled={false}>
      {type === 'crystal' && <octahedronGeometry args={[1, 0]} />}
      {type === 'bauble' && <sphereGeometry args={[1, 22, 22]} />}
      {type === 'box' && <boxGeometry args={[1, 1, 1]} />}
      {type === 'light' && <sphereGeometry args={[1, 8, 8]} />}

      {type === 'crystal' && (
        <meshPhysicalMaterial
          roughness={0.28}
          metalness={0.08}
          clearcoat={0.42}
          clearcoatRoughness={0.26}
          iridescence={0.34}
          iridescenceIOR={1.34}
          transmission={isSoftwareGl ? 0 : 0.42}
          thickness={0.6}
          ior={1.42}
          envMapIntensity={0.68}
          transparent={isSoftwareGl}
          opacity={isSoftwareGl ? 0.8 : 1}
        />
      )}

      {type === 'bauble' && (
        <meshPhysicalMaterial
          roughness={Math.max(0.26, theme.ornaments.roughness)}
          metalness={theme.ornaments.metalness * 0.62}
          clearcoat={0.46}
          clearcoatRoughness={0.24}
          sheen={0.55}
          sheenRoughness={0.45}
          envMapIntensity={0.78}
        />
      )}

      {type === 'box' && (
        <meshStandardMaterial
          roughness={0.52}
          metalness={0.24}
          envMapIntensity={0.62}
        />
      )}

      {type === 'light' && <meshBasicMaterial toneMapped={false} />}
    </instancedMesh>
  );
};
