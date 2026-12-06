import React, { useMemo, useRef, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TopperStyle, TreeThemeConfig } from '../types';
import { TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';

interface CrystalStarTopperProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  topperStyle: TopperStyle;
  isSoftwareGl: boolean;
}

const createStarShape = (points: number, outerRadius: number, innerRadius: number): THREE.Shape => {
  const shape = new THREE.Shape();
  const step = Math.PI / points;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const angle = i * step - Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
};

/**
 * Sculpted iconic 100,000-Volt ("十万伏特") frosted crystal lightning bolt silhouette.
 */
const createLightningBoltShape = (): THREE.Shape => {
  const s = new THREE.Shape();
  s.moveTo(0.18, 1.18);
  s.lineTo(-0.56, 0.08);
  s.lineTo(-0.04, 0.08);
  s.lineTo(-0.34, -1.16);
  s.lineTo(0.58, -0.02);
  s.lineTo(0.06, -0.02);
  s.closePath();
  return s;
};

/**
 * Dual-Mode Refined Frosted-Satin Concert Topper:
 * - 'lightning': Sculpted frosted 100,000V crystal lightning bolt with pearl starburst & slender rings
 * - 'star': Arendelle 8-point frosted crystal star with soft pearl core & slender rings
 */
export const CrystalStarTopper: React.FC<CrystalStarTopperProps> = ({
  busRef,
  theme,
  topperStyle,
  isSoftwareGl,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const innerRingRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);
  const crownGroupRef = useRef<THREE.Group>(null);
  const pointLightRef = useRef<THREE.PointLight>(null);

  const { primaryStarGeo, secondaryStarGeo, lightningGeo } = useMemo(() => {
    const mainShape = createStarShape(4, 1.02, 0.24);
    const mainGeo = new THREE.ExtrudeGeometry(mainShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.055,
      bevelSegments: 3,
    });
    mainGeo.center();

    const subShape = createStarShape(4, 0.7, 0.17);
    const subGeo = new THREE.ExtrudeGeometry(subShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.038,
      bevelSegments: 3,
    });
    subGeo.center();

    const boltShape = createLightningBoltShape();
    const boltGeo = new THREE.ExtrudeGeometry(boltShape, {
      depth: 0.15,
      bevelEnabled: true,
      bevelThickness: 0.085,
      bevelSize: 0.05,
      bevelSegments: 3,
    });
    boltGeo.center();

    return { primaryStarGeo: mainGeo, secondaryStarGeo: subGeo, lightningGeo: boltGeo };
  }, []);

  useEffect(() => {
    return () => {
      primaryStarGeo.dispose();
      secondaryStarGeo.dispose();
      lightningGeo.dispose();
    };
  }, [primaryStarGeo, secondaryStarGeo, lightningGeo]);

  const apexY = TREE_BASE_Y + TREE_HEIGHT + 0.52;

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const { progress, audioBass, audioEnergy } = busRef.current;
    const eased = 1 - Math.pow(1 - progress, 3);

    if (groupRef.current) {
      const y = THREE.MathUtils.lerp(apexY + 3.0, apexY, eased) + Math.sin(t * 1.45) * 0.065;
      groupRef.current.position.set(0, y, 0);
      const audioBoost = 1 + audioBass * 0.08;
      const scale = 0.86 * (0.76 + 0.24 * eased) * audioBoost;
      groupRef.current.scale.setScalar(scale);
    }

    if (crownGroupRef.current) {
      crownGroupRef.current.rotation.y = t * (0.24 + audioEnergy * 0.12);
    }

    if (innerRingRef.current) {
      innerRingRef.current.rotation.x = Math.PI * 0.35 + Math.sin(t * 0.45) * 0.12;
      innerRingRef.current.rotation.y = t * 0.36;
    }

    if (outerRingRef.current) {
      outerRingRef.current.rotation.x = -Math.PI * 0.28 + Math.cos(t * 0.36) * 0.12;
      outerRingRef.current.rotation.z = -t * 0.28;
    }

    if (pointLightRef.current) {
      pointLightRef.current.intensity = 2.6 + audioBass * 1.6 + audioEnergy * 0.9;
    }
  });

  return (
    <group ref={groupRef} position={[0, apexY, 0]}>
      <group ref={crownGroupRef}>
        {topperStyle === 'lightning' ? (
          <>
            {/* 1. Primary Sculpted Frosted 100,000-Volt Crystal Lightning Bolt */}
            <mesh geometry={lightningGeo}>
              <meshPhysicalMaterial
                color={theme.star.crystal}
                emissive={theme.star.halo}
                emissiveIntensity={0.38}
                roughness={0.24}
                metalness={0.16}
                clearcoat={0.48}
                clearcoatRoughness={0.24}
                iridescence={0.36}
                iridescenceIOR={1.34}
                transmission={isSoftwareGl ? 0 : 0.36}
                thickness={0.75}
                ior={1.44}
                envMapIntensity={0.82}
              />
            </mesh>

            {/* 2. Subtle Frosted Halo Star behind the Lightning Bolt */}
            <mesh geometry={secondaryStarGeo} scale={0.88} rotation={[0, 0, Math.PI / 4]}>
              <meshPhysicalMaterial
                color={theme.star.core}
                emissive={theme.star.crystal}
                emissiveIntensity={0.28}
                roughness={0.28}
                metalness={0.35}
                clearcoat={0.45}
                transparent
                opacity={0.62}
                envMapIntensity={0.75}
              />
            </mesh>

            {/* 3. Gentle Inner Pearl Core */}
            <mesh scale={0.2}>
              <octahedronGeometry args={[1, 0]} />
              <meshStandardMaterial
                color={theme.star.core}
                emissive={theme.star.core}
                emissiveIntensity={0.78}
                roughness={0.3}
              />
            </mesh>
          </>
        ) : (
          <>
            {/* 1. Primary Sculpted Frosted 4-Point Ice Star */}
            <mesh geometry={primaryStarGeo}>
              <meshPhysicalMaterial
                color={theme.star.crystal}
                emissive={theme.star.halo}
                emissiveIntensity={0.36}
                roughness={0.24}
                metalness={0.14}
                clearcoat={0.48}
                clearcoatRoughness={0.24}
                iridescence={0.38}
                iridescenceIOR={1.34}
                transmission={isSoftwareGl ? 0 : 0.4}
                thickness={0.72}
                ior={1.42}
                envMapIntensity={0.82}
              />
            </mesh>

            {/* 2. Secondary 45-degree rotated star layer */}
            <mesh geometry={secondaryStarGeo} rotation={[0, 0, Math.PI / 4]}>
              <meshPhysicalMaterial
                color={theme.star.core}
                emissive={theme.star.crystal}
                emissiveIntensity={0.38}
                roughness={0.28}
                metalness={0.32}
                clearcoat={0.45}
                envMapIntensity={0.78}
              />
            </mesh>

            {/* 3. Cross-plane perpendicular star */}
            <mesh geometry={secondaryStarGeo} rotation={[0, Math.PI / 2, 0]}>
              <meshPhysicalMaterial
                color={theme.star.crystal}
                emissive={theme.star.halo}
                emissiveIntensity={0.3}
                roughness={0.26}
                metalness={0.24}
                clearcoat={0.45}
                envMapIntensity={0.75}
              />
            </mesh>

            {/* 4. Gentle Inner Pearl Core */}
            <mesh scale={0.22}>
              <octahedronGeometry args={[1, 0]} />
              <meshStandardMaterial
                color={theme.star.core}
                emissive={theme.star.core}
                emissiveIntensity={0.78}
                roughness={0.3}
              />
            </mesh>
          </>
        )}
      </group>

      {/* 5. Sculpted satin spire base socket */}
      <mesh position={[0, -0.92, 0]}>
        <coneGeometry args={[0.16, 0.68, 12]} />
        <meshStandardMaterial
          color={theme.star.crystal}
          metalness={0.48}
          roughness={0.32}
          envMapIntensity={0.75}
        />
      </mesh>

      {/* 6. Slender orbiting celestial frost rings */}
      <mesh ref={innerRingRef}>
        <torusGeometry args={[1.24, 0.015, 12, 64]} />
        <meshStandardMaterial
          color={theme.star.core}
          emissive={theme.star.halo}
          emissiveIntensity={0.32}
          metalness={0.55}
          roughness={0.28}
        />
      </mesh>

      <mesh ref={outerRingRef}>
        <torusGeometry args={[1.56, 0.01, 12, 72]} />
        <meshStandardMaterial
          color={theme.star.crystal}
          emissive={theme.star.crystal}
          emissiveIntensity={0.24}
          metalness={0.5}
          roughness={0.32}
          transparent
          opacity={0.58}
        />
      </mesh>

      {/* Gentle local crown radiance */}
      <pointLight ref={pointLightRef} color={theme.star.halo} intensity={2.6} distance={11} decay={2} />
    </group>
  );
};
