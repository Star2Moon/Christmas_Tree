import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';

import { AnimationBus, PhotoItem, TreeThemeConfig } from '../types';
import { generateTreeData } from '../utils/geometry';
import { frozenAudioService } from '../services/audioService';
import { ConcertBackdrop } from './ConcertBackdrop';
import { Foliage } from './Foliage';
import { AuroraRibbon } from './AuroraRibbon';
import { CoutureTreeBows } from './CoutureTreeBows';
import { Ornaments } from './Ornaments';
import { Polaroids } from './Polaroids';
import { CrystalStarTopper } from './CrystalStarTopper';
import { SpiralGrowthComet } from './SpiralGrowthComet';
import { IcePedestal } from './IcePedestal';
import { Snowfall } from './Snowfall';
import { EncoreFireworks } from './EncoreFireworks';

interface SceneStageProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  photos: PhotoItem[];
  isSoftwareGl: boolean;
  onSelectPhoto: (index: number) => void;
}

const _bgColor = new THREE.Color();
const _fogColor = new THREE.Color();

// Smooth cubic ease-in-out for the 3.8s opening spiral-comet tree growth ritual
const easeInOutCubic = (x: number): number =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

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
  photos,
  isSoftwareGl,
  onSelectPhoto,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const treeGroupRef = useRef<THREE.Group>(null);
  const coreLightRef = useRef<THREE.PointLight>(null);
  const swipeInertiaRef = useRef(0);
  const lastStableTargetRef = useRef(1);

  // Opening spiral-comet growth clock (~3.85s ritual after a 0.25s star-sea prelude)
  const introTimerRef = useRef(0);
  const lastReplayNonceRef = useRef(0);

  // 60,000-particle pure translucent diamond-dust 5.2-turn spiral ribbon tree
  const foliageData = useMemo(
    () => generateTreeData(isSoftwareGl ? 28000 : 60000),
    [isSoftwareGl]
  );

  useFrame((state, delta) => {
    const bus = busRef.current;
    const dt = Math.min(delta, 0.08);

    // 0A. Opening Spiral-Comet Growth Ritual (0 -> 1)
    if (bus.introReplayNonce !== lastReplayNonceRef.current) {
      lastReplayNonceRef.current = bus.introReplayNonce;
      introTimerRef.current = 0;
      bus.growthProgress = 0;
      bus.progress = 1;
      lastStableTargetRef.current = 1;
    }

    if (bus.growthProgress < 1) {
      introTimerRef.current += dt;
      const rawT = Math.max(0, Math.min(1, (introTimerRef.current - 0.22) / 3.65));
      bus.growthProgress = rawT >= 1 ? 1 : easeInOutCubic(rawT);
    }

    const isPhotoZoomActive =
      bus.handPinching || bus.handPointing || bus.gestureFocusedIndex !== null;

    // 0B. Real-time Multi-Band Audio Reactivity
    const metrics = frozenAudioService.sampleMetrics();
    bus.audioPlaying = metrics.isPlaying;
    bus.audioEnergy = THREE.MathUtils.damp(bus.audioEnergy, metrics.energy, 8, dt);
    bus.audioBass = THREE.MathUtils.damp(bus.audioBass, metrics.bass, 12, dt);
    bus.audioMid = THREE.MathUtils.damp(bus.audioMid, metrics.mid, 11, dt);
    bus.audioHigh = THREE.MathUtils.damp(bus.audioHigh, metrics.high, 14, dt);
    bus.audioBassOnset = metrics.bassOnset;
    bus.audioMidOnset = metrics.midOnset;
    bus.audioHighOnset = metrics.highOnset;
    bus.audioChorus = THREE.MathUtils.damp(bus.audioChorus, metrics.chorus, 2.4, dt);

    if (coreLightRef.current) {
      coreLightRef.current.intensity =
        (2.1 + bus.audioBass * 1.6 + bus.audioEnergy * 0.8) * bus.growthProgress;
    }

    // 1. Morph Progress (strictly frozen while pinching/inspecting a 3D photo so nebula NEVER collapses on pinch!)
    let target = lastStableTargetRef.current;
    if (bus.growthProgress < 0.92) {
      target = 1;
      lastStableTargetRef.current = 1;
    } else if (!isPhotoZoomActive) {
      if (bus.handDetected) {
        target = bus.handOpen ? 0 : 1;
      } else if (bus.manualExploded || bus.pointerHoldExplode) {
        target = 0;
      } else {
        target = bus.targetProgress;
      }
      lastStableTargetRef.current = target;
    }

    const dampLambda = target < bus.progress ? 4.4 : 2.2;
    bus.progress = THREE.MathUtils.damp(bus.progress, target, dampLambda, dt);

    // 2. Direct-follow palm-swipe rotation + silky inertial flick glide
    if (treeGroupRef.current) {
      const pendingDx = bus.handPendingDeltaX;
      bus.handPendingDeltaX = 0;

      if (isPhotoZoomActive) {
        swipeInertiaRef.current = THREE.MathUtils.damp(swipeInertiaRef.current, 0, 9.0, dt);
      } else {
        // Gentle damping when hovering a photo target so aiming stays steady before pinching
        const steerGain = bus.gestureHoveredIndex !== null ? 1.35 : 3.65;
        if (bus.handDetected && Math.abs(pendingDx) > 0) {
          treeGroupRef.current.rotation.y += THREE.MathUtils.clamp(
            pendingDx * steerGain,
            -0.38,
            0.38
          );
        }

        if (bus.handDetected && bus.gestureHoveredIndex === null && Math.abs(bus.handVelocityX) > 0.45) {
          const impulse = THREE.MathUtils.clamp(bus.handVelocityX * 2.05, -4.8, 4.8);
          swipeInertiaRef.current = THREE.MathUtils.lerp(swipeInertiaRef.current, impulse, 0.34);
        }

        if (Math.abs(swipeInertiaRef.current) > 0.002) {
          treeGroupRef.current.rotation.y += swipeInertiaRef.current * dt;
          swipeInertiaRef.current = THREE.MathUtils.damp(swipeInertiaRef.current, 0, 2.35, dt);
        } else {
          swipeInertiaRef.current = 0;
        }

        const idleSpeed =
          bus.autoRotate &&
          !bus.hoveredPhotoId &&
          !bus.handDetected &&
          Math.abs(swipeInertiaRef.current) < 0.08
            ? 0.12
            : 0;
        treeGroupRef.current.rotation.y += idleSpeed * dt;
      }
    }

    // 3. Subtle camera elevation parallax when hand is raised/lowered (paused during 3D photo close-up)
    if (bus.handDetected && !isPhotoZoomActive && !bus.userOrbiting && controlsRef.current) {
      const desiredY = 3.6 + bus.handPosition.y * 3.8;
      state.camera.position.y = THREE.MathUtils.damp(state.camera.position.y, desiredY, 2.5, dt);
      controlsRef.current.update();
    }
  });

  return (
    <>
      <StudioAtmosphere theme={theme} />

      {/* 1. Obsidian Cosmos + Subtle Northern Aurora Curtains + Distant Alpine Horizon */}
      <ConcertBackdrop busRef={busRef} theme={theme} />

      {/* 2. Classic Music-Synced 3-Band Distant Champagne & Rose Fireworks */}
      <EncoreFireworks busRef={busRef} theme={theme} />

      {/* 3. Low-Key Gallery Lighting Rig */}
      <hemisphereLight args={[theme.scene.hemiSky, theme.scene.hemiGround, 0.56]} />
      <directionalLight position={[12, 18, 14]} intensity={1.15} color={theme.scene.keyLightColor} />
      <directionalLight position={[-15, 11, -12]} intensity={0.85} color={theme.scene.rimLightColor} />
      <pointLight
        ref={coreLightRef}
        position={[0, 1.4, 0]}
        intensity={2.1}
        color={theme.scene.coreLightColor}
        distance={15}
        decay={2}
      />

      {/* Interactive 360° Orbit Controls */}
      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={[0, 0.45, 0]}
        enablePan={false}
        enableDamping={!isSoftwareGl}
        dampingFactor={0.055}
        rotateSpeed={0.68}
        zoomSpeed={0.85}
        minDistance={8.5}
        maxDistance={36}
        minPolarAngle={0.22}
        maxPolarAngle={Math.PI * 0.53}
        onStart={() => {
          busRef.current.userOrbiting = true;
        }}
        onEnd={() => {
          busRef.current.userOrbiting = false;
        }}
      />

      {/* 4. Translucent 60k Spiral Tree + Flowing Golden Organza Ribbons + Floating Charms + Base Crystal Star Lanterns + Polaroids */}
      <group ref={treeGroupRef}>
        <Foliage data={foliageData} busRef={busRef} theme={theme} />
        <AuroraRibbon busRef={busRef} theme={theme} />
        <CoutureTreeBows busRef={busRef} theme={theme} />
        <Ornaments
          type="starLantern"
          count={12}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Ornaments
          type="starCharm"
          count={38}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Ornaments
          type="bell"
          count={32}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <Ornaments
          type="crystal"
          count={44}
          busRef={busRef}
          theme={theme}
          isSoftwareGl={isSoftwareGl}
        />
        <SpiralGrowthComet busRef={busRef} theme={theme} />
        <CrystalStarTopper busRef={busRef} theme={theme} isSoftwareGl={isSoftwareGl} />
        <Polaroids
          photos={photos}
          busRef={busRef}
          theme={theme}
          onSelectPhoto={onSelectPhoto}
        />
      </group>

      {/* 4b. Expansive 30,000-Particle Champagne-Gold Concentric Ripple Galaxy Floor */}
      <IcePedestal busRef={busRef} theme={theme} isSoftwareGl={isSoftwareGl} />

      {/* 5. Crisp 6-Point Dendritic Hexagonal Snowfall */}
      <Snowfall count={220} theme={theme} />

      {/* Calibrated Cinema Bloom (threshold 1.02 strictly protects pure #FFFFFF Polaroids from any glow bleed) */}
      {!isSoftwareGl && (
        <EffectComposer multisampling={0}>
          <Bloom luminanceThreshold={1.02} mipmapBlur intensity={0.56} radius={0.46} />
          <Vignette eskil={false} offset={0.28} darkness={0.52} />
        </EffectComposer>
      )}
    </>
  );
};
