import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';

import { AnimationBus, PhotoItem, TopperStyle, TreeThemeConfig } from '../types';
import { generateTreeData } from '../utils/geometry';
import { frozenAudioService } from '../services/audioService';
import { ConcertBackdrop } from './ConcertBackdrop';
import { SculptedTreeCore } from './SculptedTreeCore';
import { Foliage } from './Foliage';
import { Ornaments } from './Ornaments';
import { Polaroids } from './Polaroids';
import { CrystalStarTopper } from './CrystalStarTopper';
import { AuroraRibbon } from './AuroraRibbon';
import { IcePedestal } from './IcePedestal';
import { Snowfall } from './Snowfall';
import { SuLongDolls } from './SuLongDolls';
import { EncoreFireworks } from './EncoreFireworks';

interface SceneStageProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  topperStyle: TopperStyle;
  photos: PhotoItem[];
  isSoftwareGl: boolean;
  onSelectPhoto: (index: number) => void;
}

const _bgColor = new THREE.Color();
const _fogColor = new THREE.Color();

/**
 * Zero-dependency procedural studio reflection map (RoomEnvironment + PMREMGenerator)
 * plus smoothly animated background & horizon-matched FogExp2.
 */
const StudioAtmosphere: React.FC<{ theme: TreeThemeConfig }> = ({ theme }) => {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();

    scene.background = new THREE.Color(theme.scene.background);
    scene.fog = new THREE.FogExp2(theme.scene.fogColor, theme.scene.fogDensity);

    return () => {
      envRT.dispose();
      scene.environment = null;
    };
    // Initialize environment once per WebGL context
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene]);

  useFrame((_, delta) => {
    const blend = 1 - Math.exp(-4.5 * delta);
    if (scene.background instanceof THREE.Color) {
      _bgColor.set(theme.scene.background);
      scene.background.lerp(_bgColor, blend);
    }
    if (scene.fog instanceof THREE.FogExp2) {
      _fogColor.set(theme.scene.fogColor);
      scene.fog.color.lerp(_fogColor, blend);
      scene.fog.density = THREE.MathUtils.damp(scene.fog.density, theme.scene.fogDensity, 4, delta);
    }
  });

  return null;
};

export const SceneStage: React.FC<SceneStageProps> = ({
  busRef,
  theme,
  topperStyle,
  photos,
  isSoftwareGl,
  onSelectPhoto,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const treeGroupRef = useRef<THREE.Group>(null);
  const coreLightRef = useRef<THREE.PointLight>(null);
  const swipeInertiaRef = useRef(0);
  const lastStableTargetRef = useRef(1);

  // Grand 38,000-particle stardust nebula tree with dual champagne-gold spiral light-chain garlands
  const foliageData = useMemo(() => generateTreeData(38000), []);

  useFrame((state, delta) => {
    const bus = busRef.current;
    const isPhotoZoomActive = bus.handPointing || bus.gestureFocusedIndex !== null;

    // 0. Real-time Multi-Band Audio Reactivity (feeds fireworks onset choreography, ribbon, dolls & crystal pulse)
    const metrics = frozenAudioService.sampleMetrics();
    bus.audioPlaying = metrics.isPlaying;
    bus.audioEnergy = THREE.MathUtils.damp(bus.audioEnergy, metrics.energy, 8, delta);
    bus.audioBass = THREE.MathUtils.damp(bus.audioBass, metrics.bass, 12, delta);
    bus.audioMid = THREE.MathUtils.damp(bus.audioMid, metrics.mid, 11, delta);
    bus.audioHigh = THREE.MathUtils.damp(bus.audioHigh, metrics.high, 14, delta);
    bus.audioBassOnset = metrics.bassOnset;
    bus.audioMidOnset = metrics.midOnset;
    bus.audioHighOnset = metrics.highOnset;
    bus.audioChorus = THREE.MathUtils.damp(bus.audioChorus, metrics.chorus, 2.4, delta);

    if (coreLightRef.current) {
      coreLightRef.current.intensity = 3.1 + bus.audioBass * 2.2 + bus.audioEnergy * 1.1;
    }

    // 1. Morph Progress (frozen while inspecting a 3D gesture-focused photo so pointing never morphs the tree)
    let target = lastStableTargetRef.current;
    if (!isPhotoZoomActive) {
      if (bus.handDetected) {
        target = bus.handOpen ? 0 : 1;
      } else if (bus.manualExploded || bus.pointerHoldExplode) {
        target = 0;
      } else {
        target = bus.targetProgress;
      }
      lastStableTargetRef.current = target;
    }

    const dampLambda = target < bus.progress ? 4.4 : 2.1;
    bus.progress = THREE.MathUtils.damp(bus.progress, target, dampLambda, delta);

    // 2. Direct-follow palm-swipe rotation + silky inertial flick glide
    if (treeGroupRef.current) {
      const pendingDx = bus.handPendingDeltaX;
      bus.handPendingDeltaX = 0;

      if (isPhotoZoomActive) {
        // Serene stationary backdrop while 3D photo is zoomed in front of camera
        swipeInertiaRef.current = THREE.MathUtils.damp(swipeInertiaRef.current, 0, 8.5, delta);
      } else {
        // Direct 1:1 horizontal palm follow (moving hand right spins front of tree right)
        if (bus.handDetected && Math.abs(pendingDx) > 0) {
          treeGroupRef.current.rotation.y += THREE.MathUtils.clamp(pendingDx * 3.85, -0.42, 0.42);
        }

        // Inject smooth physical inertia on brisk left/right palm flicks
        if (bus.handDetected && Math.abs(bus.handVelocityX) > 0.42) {
          const impulse = THREE.MathUtils.clamp(bus.handVelocityX * 2.15, -5.2, 5.2);
          swipeInertiaRef.current = THREE.MathUtils.lerp(swipeInertiaRef.current, impulse, 0.36);
        }

        // Apply velvety decaying inertial glide
        if (Math.abs(swipeInertiaRef.current) > 0.002) {
          treeGroupRef.current.rotation.y += swipeInertiaRef.current * delta;
          swipeInertiaRef.current = THREE.MathUtils.damp(swipeInertiaRef.current, 0, 2.25, delta);
        } else {
          swipeInertiaRef.current = 0;
        }

        // Gentle idle auto-rotation when no hand is steering & no photo is hovered
        const idleSpeed =
          bus.autoRotate && !bus.hoveredPhotoId && !bus.handDetected && Math.abs(swipeInertiaRef.current) < 0.08
            ? 0.11
            : 0;
        treeGroupRef.current.rotation.y += idleSpeed * delta;
      }
    }

    // 3. Subtle camera elevation parallax when hand is raised/lowered (paused during 3D photo close-up)
    if (bus.handDetected && !isPhotoZoomActive && !bus.userOrbiting && controlsRef.current) {
      const desiredY = 2.8 + bus.handPosition.y * 4.2;
      state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, desiredY, 2.5, delta);
      controlsRef.current.update();
    }
  });

  return (
    <>
      <StudioAtmosphere theme={theme} />

      {/* 1. French Cream Winter-Night Moonlit Atelier & 50mm Cinema Bokeh */}
      <ConcertBackdrop busRef={busRef} theme={theme} />

      {/* 2. Restrained Distant High-Definition Champagne & Rose Fireworks */}
      <EncoreFireworks busRef={busRef} theme={theme} />

      {/* 3. Editorial 4-Point Warm-Cool Cinema Film Lighting Rig */}
      <hemisphereLight args={[theme.scene.hemiSky, theme.scene.hemiGround, 0.78]} />
      <directionalLight position={[13, 19, 15]} intensity={1.55} color={theme.scene.keyLightColor} />
      <directionalLight position={[-16, 12, -14]} intensity={1.25} color={theme.scene.rimLightColor} />
      <pointLight
        ref={coreLightRef}
        position={[0, 1.5, 0]}
        intensity={3.1}
        color={theme.scene.coreLightColor}
        distance={16}
        decay={2}
      />
      <pointLight
        position={[4.5, -3.2, 8.5]}
        intensity={1.45}
        color={theme.concert.beamPrimary}
        distance={18}
        decay={2}
      />

      {/* Interactive 360° Orbit Controls */}
      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={[0, 0.85, 0]}
        enablePan={false}
        enableDamping={!isSoftwareGl}
        dampingFactor={0.055}
        rotateSpeed={0.68}
        zoomSpeed={0.85}
        minDistance={8.5}
        maxDistance={36}
        minPolarAngle={0.25}
        maxPolarAngle={Math.PI * 0.54}
        onStart={() => {
          busRef.current.userOrbiting = true;
        }}
        onEnd={() => {
          busRef.current.userOrbiting = false;
        }}
      />

      {/* 4. Hero Frosted-Satin Couture Tree, SuLong Plush Dolls, Ticket-Stub Gallery & Stage */}
      <group ref={treeGroupRef}>
        <SculptedTreeCore busRef={busRef} theme={theme} isSoftwareGl={isSoftwareGl} />
        <Foliage data={foliageData} busRef={busRef} theme={theme} />
        <CrystalStarTopper
          busRef={busRef}
          theme={theme}
          topperStyle={topperStyle}
          isSoftwareGl={isSoftwareGl}
        />
        <AuroraRibbon busRef={busRef} theme={theme} />
        <Ornaments
          type="crystal"
          count={28}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Ornaments
          type="bauble"
          count={44}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Ornaments
          type="box"
          count={10}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Ornaments
          type="light"
          count={120}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Polaroids
          photos={photos}
          busRef={busRef}
          theme={theme}
          onSelectPhoto={onSelectPhoto}
        />
        <SuLongDolls busRef={busRef} theme={theme} />
      </group>

      {/* 4b. Seamless Dark-Pearl Mirror Ice Horizon */}
      <IcePedestal busRef={busRef} theme={theme} isSoftwareGl={isSoftwareGl} />

      {/* 5. Gentle Slow-Drifting Winter Snowfall */}
      <Snowfall count={260} theme={theme} />

      {/* Calibrated Editorial Cinema Bloom & Soft Film Vignette */}
      {!isSoftwareGl && (
        <EffectComposer multisampling={0}>
          <Bloom luminanceThreshold={1.06} mipmapBlur intensity={0.4} radius={0.34} />
          <Vignette eskil={false} offset={0.22} darkness={0.54} />
        </EffectComposer>
      )}
    </>
  );
};
