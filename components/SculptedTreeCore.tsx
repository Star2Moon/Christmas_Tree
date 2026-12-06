import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { TREE_BASE_RADIUS, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

interface SculptedTreeCoreProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  isSoftwareGl: boolean;
}

/**
 * Generates an ultra-ethereal, smoothly shaded gossamer mist inner-volume tier
 * that gives the 38,000-particle stardust tree a soft luminous inner silhouette
 * without ever blocking or competing with the stardust particles.
 */
const createMistVeilTierGeo = (
  topRadius: number,
  bottomRadius: number,
  height: number,
  flutes: number
): THREE.BufferGeometry => {
  const radialSegments = flutes * 4;
  const heightSegments = 6;
  const geo = new THREE.CylinderGeometry(
    topRadius,
    bottomRadius,
    height,
    radialSegments,
    heightSegments,
    true
  );

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.sqrt(x * x + z * z);

    if (r > 0.01) {
      const angle = Math.atan2(z, x);
      const t = Math.max(0, Math.min(1, (y + height * 0.5) / height));
      const oneMinusT = Math.max(0, 1 - t);
      const lowerWeight = Math.pow(oneMinusT, 1.25);

      const fluteWave = 1.0 + 0.08 * Math.cos(angle * flutes) * lowerWeight;
      const flare = 1.0 + 0.05 * Math.pow(oneMinusT, 2.0);
      const droop = -0.08 * Math.max(0, Math.cos(angle * flutes)) * lowerWeight;

      const scaleR = fluteWave * flare;
      pos.setXYZ(i, x * scaleR, y + droop, z * scaleR);
    }
  }

  geo.computeVertexNormals();
  return geo;
};

const _baseCol = new THREE.Color();
const _emissiveCol = new THREE.Color();
const _sheenCol = new THREE.Color();

export const SculptedTreeCore: React.FC<SculptedTreeCoreProps> = ({
  busRef,
  theme,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const tierRefs = useRef<Array<THREE.Group | null>>([]);

  // Gossamer translucent nebula-mist inner core (lets 38K stardust particles shine as the hero!)
  const mistVeilMaterial = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(theme.treeCore.baseColor),
        emissive: new THREE.Color(theme.treeCore.frostEmissive),
        emissiveIntensity: 0.36,
        roughness: 0.65,
        metalness: 0.05,
        sheen: 0.9,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color(theme.treeCore.sheenColor),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        side: THREE.DoubleSide,
        envMapIntensity: 0.35,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const tiers = useMemo(() => {
    const count = 9;
    return Array.from({ length: count }, (_, i) => {
      const frac = i / count;
      const nextFrac = Math.min(1, (i + 1.38) / count);

      const bottomR = Math.pow(Math.max(0, 1 - frac), 0.9) * (TREE_BASE_RADIUS * 0.72);
      const topR = Math.max(0.06, Math.pow(Math.max(0, 1 - nextFrac), 0.92) * (TREE_BASE_RADIUS * 0.45));
      const tierH = (TREE_HEIGHT / count) * 1.44;
      const centerY = TREE_BASE_Y + frac * (TREE_HEIGHT * 0.89) + tierH * 0.44;
      const flutes = Math.max(7, 13 - Math.floor(i * 0.6));

      return {
        id: i,
        y: centerY,
        rotY: i * 0.48,
        geo: createMistVeilTierGeo(topR, bottomR, tierH, flutes),
      };
    });
  }, []);

  useEffect(() => {
    return () => {
      tiers.forEach((t) => t.geo.dispose());
      mistVeilMaterial.dispose();
    };
  }, [tiers, mistVeilMaterial]);

  useFrame((_, delta) => {
    const { progress, audioBass, audioEnergy } = busRef.current;
    const blend = 1 - Math.exp(-5 * delta);

    const visibleFactor = THREE.MathUtils.smoothstep(progress, 0.28, 0.96);
    if (groupRef.current) {
      groupRef.current.visible = visibleFactor > 0.01;
    }

    tiers.forEach((tier, i) => {
      const grp = tierRefs.current[i];
      if (!grp) return;
      const localVis = THREE.MathUtils.smoothstep(progress, 0.2 + i * 0.035, 0.76 + i * 0.03);
      const s = Math.max(0.001, localVis);
      grp.scale.set(s, s, s);
      grp.position.y = tier.y - (1 - localVis) * 1.1;
    });

    _baseCol.set(theme.treeCore.baseColor);
    _emissiveCol.set(theme.treeCore.frostEmissive);
    _sheenCol.set(theme.treeCore.sheenColor);

    mistVeilMaterial.color.lerp(_baseCol, blend);
    mistVeilMaterial.emissive.lerp(_emissiveCol, blend);
    mistVeilMaterial.sheenColor.lerp(_sheenCol, blend);
    mistVeilMaterial.emissiveIntensity = 0.34 + audioEnergy * 0.24 + audioBass * 0.18;
    mistVeilMaterial.opacity = visibleFactor * 0.23;
  });

  return (
    <group ref={groupRef}>
      {tiers.map((tier, idx) => (
        <group
          key={tier.id}
          position={[0, tier.y, 0]}
          rotation={[0, tier.rotY, 0]}
          ref={(el) => {
            tierRefs.current[idx] = el;
          }}
        >
          <mesh geometry={tier.geo} material={mistVeilMaterial} />
        </group>
      ))}
    </group>
  );
};
