import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

/**
 * Builds a clean, sculpted 3D single eighth note (♪) geometry using ExtrudeGeometry.
 */
const createSingleNoteGeo = (): THREE.BufferGeometry => {
  const unified = new THREE.Shape();
  // Start at bottom-right of notehead and sweep around cleanly
  unified.moveTo(-0.2, -0.24);
  unified.bezierCurveTo(-0.2, -0.35, 0.04, -0.36, 0.06, -0.24);
  // Up right side of stem
  unified.lineTo(0.06, 0.34);
  // Sweeping musical flag
  unified.bezierCurveTo(0.24, 0.28, 0.28, 0.08, 0.15, -0.02);
  unified.bezierCurveTo(0.2, 0.08, 0.15, 0.18, 0.01, 0.21);
  // Down left side of stem
  unified.lineTo(0.01, -0.17);
  unified.bezierCurveTo(-0.06, -0.12, -0.2, -0.15, -0.2, -0.24);
  unified.closePath();

  const geo = new THREE.ExtrudeGeometry(unified, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
};

/**
 * Builds a clean, sculpted 3D beamed double eighth note (♫) silhouette using ExtrudeGeometry.
 */
const createDoubleNoteGeo = (): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  // Left notehead + stem up to slanted top beam -> right stem -> right notehead -> inner cutout path
  s.moveTo(-0.34, -0.26);
  s.bezierCurveTo(-0.34, -0.36, -0.12, -0.36, -0.1, -0.24);
  s.lineTo(-0.1, 0.22);
  s.lineTo(0.26, 0.32);
  s.lineTo(0.26, -0.12);
  s.bezierCurveTo(0.2, -0.07, 0.06, -0.1, 0.06, -0.18);
  s.bezierCurveTo(0.06, -0.28, 0.28, -0.28, 0.31, -0.16);
  s.lineTo(0.31, 0.4);
  s.lineTo(-0.15, 0.28);
  s.lineTo(-0.15, -0.19);
  s.bezierCurveTo(-0.22, -0.14, -0.34, -0.17, -0.34, -0.26);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
};

interface NoteOrbitItem {
  id: number;
  isDouble: boolean;
  isGold: boolean;
  orbitRadius: number;
  baseY: number;
  baseAngle: number;
  orbitSpeed: number;
  bobSpeed: number;
  phase: number;
  scale: number;
  chaosPos: THREE.Vector3;
}

interface FloatingMusicNotesProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

const _cGold = new THREE.Color();
const _cPink = new THREE.Color();
const _tmpPos = new THREE.Vector3();

/**
 * 24 Sculpted 3D Luminous Floating Musical Notes (♪ / ♫) orbiting gracefully around the concert tree
 * and pulsing in scale & luminance with real-time musical beats.
 */
export const FloatingMusicNotes: React.FC<FloatingMusicNotesProps> = ({ busRef, theme }) => {
  const meshRefs = useRef<Array<THREE.Mesh | null>>([]);

  const { singleGeo, doubleGeo, goldMat, pinkMat } = useMemo(() => {
    return {
      singleGeo: createSingleNoteGeo(),
      doubleGeo: createDoubleNoteGeo(),
      goldMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#FFF1C7'),
        emissive: new THREE.Color('#F5C878'),
        emissiveIntensity: 0.65,
        roughness: 0.24,
        metalness: 0.62,
        clearcoat: 0.65,
        clearcoatRoughness: 0.2,
        envMapIntensity: 0.9,
      }),
      pinkMat: new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#FFD6EA'),
        emissive: new THREE.Color('#F472B6'),
        emissiveIntensity: 0.62,
        roughness: 0.26,
        metalness: 0.45,
        clearcoat: 0.6,
        clearcoatRoughness: 0.22,
        envMapIntensity: 0.85,
      }),
    };
  }, []);

  useEffect(() => {
    return () => {
      singleGeo.dispose();
      doubleGeo.dispose();
      goldMat.dispose();
      pinkMat.dispose();
    };
  }, [singleGeo, doubleGeo, goldMat, pinkMat]);

  const notes = useMemo<NoteOrbitItem[]>(() => {
    const count = 24;
    return Array.from({ length: count }, (_, i) => {
      const frac = (i + 0.5) / count;
      const y = TREE_BASE_Y + 1.8 + frac * (TREE_HEIGHT * 0.88);
      const orbitRadius = 5.4 + (i % 4) * 1.15 - frac * 1.65;
      const baseAngle = (i / count) * Math.PI * 2 + (i % 3) * 0.42;
      const chaosR = 11.2 + (i % 5) * 1.3;

      return {
        id: i,
        isDouble: i % 2 === 0,
        isGold: i % 3 !== 0,
        orbitRadius: Math.max(3.8, orbitRadius),
        baseY: y,
        baseAngle,
        orbitSpeed: (0.14 + (i % 5) * 0.03) * (i % 2 === 0 ? 1 : -0.82),
        bobSpeed: 1.1 + (i % 4) * 0.28,
        phase: i * 0.92,
        scale: 0.52 + (i % 3) * 0.14,
        chaosPos: new THREE.Vector3(
          Math.cos(baseAngle * 1.4) * chaosR,
          (frac - 0.5) * 12.0 + 1.5,
          Math.sin(baseAngle * 1.4) * chaosR
        ),
      };
    });
  }, []);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const { progress, audioBass, audioEnergy } = busRef.current;
    const eased = 1 - Math.pow(Math.max(0, 1 - progress), 3.0);
    const blend = 1 - Math.exp(-4.5 * delta);

    _cGold.set(theme.id === 'frozen' ? '#BAE6FD' : '#FDE68A');
    _cPink.set(theme.concert.lightstickPrimary);

    goldMat.emissive.lerp(_cGold, blend);
    pinkMat.emissive.lerp(_cPink, blend);
    goldMat.emissiveIntensity = 0.55 + audioBass * 0.72 + audioEnergy * 0.35;
    pinkMat.emissiveIntensity = 0.52 + audioBass * 0.68 + audioEnergy * 0.35;

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const mesh = meshRefs.current[i];
      if (!mesh) continue;

      const angle = n.baseAngle + t * n.orbitSpeed;
      const bobY = Math.sin(t * n.bobSpeed + n.phase) * (0.36 + audioBass * 0.22);

      _tmpPos.set(
        Math.cos(angle) * n.orbitRadius,
        n.baseY + bobY,
        Math.sin(angle) * n.orbitRadius
      );

      mesh.position.lerpVectors(n.chaosPos, _tmpPos, eased);

      // Gentle waltzing spin facing outward + playful musical beat tilt
      mesh.rotation.set(
        Math.sin(t * 1.3 + n.phase) * 0.16,
        -angle + Math.PI / 2 + Math.sin(t * 0.9 + n.phase) * 0.32,
        Math.cos(t * 1.5 + n.phase) * 0.18
      );

      const beatScale = 1.0 + audioBass * 0.22 * (0.5 + 0.5 * Math.sin(t * 4.0 + n.phase));
      mesh.scale.setScalar(n.scale * beatScale);
    }
  });

  return (
    <group>
      {notes.map((n, idx) => (
        <mesh
          key={n.id}
          geometry={n.isDouble ? doubleGeo : singleGeo}
          material={n.isGold ? goldMat : pinkMat}
          ref={(el) => {
            meshRefs.current[idx] = el;
          }}
        />
      ))}
    </group>
  );
};
