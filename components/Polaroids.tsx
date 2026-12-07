import React, { useRef, useMemo, useState, useEffect } from 'react';
import { useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, PhotoItem, TreeThemeConfig } from '../types';
import { generatePolaroidLayout, PolaroidPlacement, TREE_BASE_Y, TREE_HEIGHT } from '../utils/geometry';
import { createPolaroidCardTexture } from '../services/photoLoaderService';
import { frozenAudioService } from '../services/audioService';

// Shared geometries across all polaroid instances (minimizes GPU memory even with 120 photos)
const FRAME_GEO = new THREE.BoxGeometry(1.16, 1.38, 0.045);
const PHOTO_GEO = new THREE.PlaneGeometry(1.08, 1.29);
const CLASP_GEO = new THREE.TorusGeometry(0.075, 0.015, 8, 18);
const HALO_GEO = new THREE.PlaneGeometry(1.88, 2.18);

// Reusable scratch math objects (zero allocations per frame)
const _basePos = new THREE.Vector3();
const _heroWorldPos = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _treeEuler = new THREE.Euler();
const _swayEuler = new THREE.Euler();
const _inspectEuler = new THREE.Euler();
const _treeQuat = new THREE.Quaternion();
const _chaosQuat = new THREE.Quaternion();
const _swayQuat = new THREE.Quaternion();
const _inspectQuat = new THREE.Quaternion();
const _restQuat = new THREE.Quaternion();
const _parentQuat = new THREE.Quaternion();
const _heroLocalQuat = new THREE.Quaternion();
const _worldPos = new THREE.Vector3();
const _worldQuat = new THREE.Quaternion();
const _cardNormal = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _ndc = new THREE.Vector3();

let cachedHaloTex: THREE.CanvasTexture | null = null;
const getFocusHaloTexture = (): THREE.CanvasTexture => {
  if (cachedHaloTex) return cachedHaloTex;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.14,
      size * 0.5,
      size * 0.5,
      size * 0.5
    );
    grad.addColorStop(0.0, 'rgba(255, 246, 230, 0.94)');
    grad.addColorStop(0.46, 'rgba(242, 209, 150, 0.44)');
    grad.addColorStop(0.78, 'rgba(232, 194, 206, 0.16)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedHaloTex = tex;
  return tex;
};

interface SinglePolaroidProps {
  photo: PhotoItem;
  placement: PolaroidPlacement;
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  maxAnisotropy: number;
  registerGroup: (index: number, group: THREE.Group | null) => void;
  onSelect: (index: number) => void;
}

const SinglePolaroid: React.FC<SinglePolaroidProps> = React.memo(
  ({ photo, placement, busRef, theme, maxAnisotropy, registerGroup, onSelect }) => {
    const groupRef = useRef<THREE.Group>(null);
    const photoMatRef = useRef<THREE.MeshBasicMaterial>(null);
    const haloMeshRef = useRef<THREE.Mesh>(null);
    const haloMatRef = useRef<THREE.MeshBasicMaterial>(null);

    const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);
    const hoveredRef = useRef(false);
    const hoverScaleRef = useRef(1);
    const focusMixRef = useRef(0);

    const haloTex = useMemo(() => getFocusHaloTexture(), []);
    const cardTierNorm = useMemo(
      () => Math.max(0, Math.min(1, (placement.targetPos.y - TREE_BASE_Y) / TREE_HEIGHT)),
      [placement.targetPos.y]
    );

    useEffect(() => {
      registerGroup(placement.index, groupRef.current);
      return () => registerGroup(placement.index, null);
    }, [placement.index, registerGroup]);

    useEffect(() => {
      let cancelled = false;
      let createdTex: THREE.CanvasTexture | null = null;

      const delay = Math.min(placement.index * 16, 1200);
      const timer = window.setTimeout(() => {
        if (cancelled) return;
        createPolaroidCardTexture(photo, placement.index, theme, maxAnisotropy).then((tex) => {
          if (cancelled) {
            tex.dispose();
            return;
          }
          createdTex = tex;
          setTexture(tex);
        });
      }, delay);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
        if (createdTex) {
          createdTex.dispose();
        }
      };
    }, [photo, placement.index, theme.id, maxAnisotropy]);

    useFrame(({ clock, camera }, delta) => {
      const grp = groupRef.current;
      if (!grp || !grp.parent) return;

      const bus = busRef.current;
      const progress = bus.progress;
      const eased = 1 - Math.pow(1 - progress, 3.4);
      const t = clock.getElapsedTime();

      // 0. Opening Spiral-Comet Growth Gate: Polaroids blossom smoothly tier-by-tier behind the ascending comet!
      const growthGate = THREE.MathUtils.smoothstep(
        bus.growthProgress * 1.08,
        cardTierNorm - 0.02,
        cardTierNorm + 0.14
      );
      if (growthGate <= 0.002) {
        grp.visible = false;
        return;
      }
      grp.visible = true;

      // 1. Base position on tree mantle or floating 3D nebula gallery
      _basePos.lerpVectors(placement.chaosPos, placement.targetPos, eased);
      const swayAmp = THREE.MathUtils.lerp(0.2, 0.04, eased);
      _basePos.y += Math.sin(t * 1.1 + placement.phase) * swayAmp;

      // Pointer hover OR Spatial Hand Aiming highlight (Video 2 pre-pinch target feedback)
      const isAimHovered =
        bus.handDetected &&
        bus.gestureHoveredIndex === placement.index &&
        bus.gestureFocusedIndex === null &&
        !bus.lightboxOpen;
      const isHighlighted = (hoveredRef.current || isAimHovered) && bus.gestureFocusedIndex === null;

      const targetHover = isHighlighted ? 1.26 : 1.0;
      hoverScaleRef.current = THREE.MathUtils.damp(hoverScaleRef.current, targetHover, 10, delta);
      const baseScale =
        placement.cardScale * (0.88 + 0.12 * eased) * hoverScaleRef.current * growthGate;

      // 2. Orientation:
      // - On formed tree (eased = 1): tangential outward along cone mantle
      // - In unleashed nebula (eased = 0): gently billboarded toward camera so ALL floating photos are readable & aimable!
      grp.parent.getWorldQuaternion(_parentQuat);
      _heroLocalQuat.copy(_parentQuat).invert().multiply(camera.quaternion);

      _swayEuler.set(
        Math.sin(t * 0.65 + placement.phase) * 0.09,
        Math.sin(t * 0.45 + placement.phase) * 0.14,
        Math.cos(t * 0.55 + placement.phase) * 0.06
      );
      _swayQuat.setFromEuler(_swayEuler);
      _chaosQuat.copy(_heroLocalQuat).multiply(_swayQuat);

      _treeEuler.set(
        placement.targetTilt,
        placement.targetYaw,
        Math.sin(t * 1.05 + placement.phase) * 0.03
      );
      _treeQuat.setFromEuler(_treeEuler);

      _restQuat.copy(_chaosQuat).slerp(_treeQuat, eased);

      // Subtle forward lift toward viewer when highlighted by pointer or hand aiming cursor
      if (hoverScaleRef.current > 1.01) {
        const lift = (hoverScaleRef.current - 1.0) * 1.65;
        _cardNormal.set(0, 0, 1).applyQuaternion(_restQuat);
        _basePos.addScaledVector(_cardNormal, lift);
      }

      // 3. Pinch-to-Grab 3D Fly-To-Camera Hero Showcase
      const isGestureFocused = bus.gestureFocusedIndex === placement.index && !bus.lightboxOpen;
      focusMixRef.current = THREE.MathUtils.damp(
        focusMixRef.current,
        isGestureFocused ? 1 : 0,
        isGestureFocused ? 7.8 : 6.2,
        delta
      );

      const fm = focusMixRef.current;
      if (fm > 0.002) {
        _camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

        const showcaseDist = 5.35;
        const floatY = 0.2 + Math.sin(t * 1.55) * 0.03;
        _heroWorldPos
          .copy(camera.position)
          .addScaledVector(_camFwd, showcaseDist)
          .addScaledVector(_camUp, floatY);

        grp.parent.worldToLocal(_heroWorldPos);

        // Subtle tactile 3D tilt following pinched hand position
        _inspectEuler.set(
          -bus.handAimPos.y * 0.065,
          bus.handAimPos.x * 0.085,
          0
        );
        _inspectQuat.setFromEuler(_inspectEuler);
        _heroLocalQuat.multiply(_inspectQuat);

        const smoothFm = fm * fm * (3 - 2 * fm);
        grp.position.lerpVectors(_basePos, _heroWorldPos, smoothFm);
        grp.quaternion.copy(_restQuat).slerp(_heroLocalQuat, smoothFm);
        grp.scale.setScalar(THREE.MathUtils.lerp(baseScale, 2.38, smoothFm));
        grp.renderOrder = fm > 0.12 ? 20 : 0;

        if (photoMatRef.current) {
          const neutralLuma = THREE.MathUtils.lerp(0.92, 1.0, smoothFm);
          photoMatRef.current.color.setRGB(neutralLuma, neutralLuma, neutralLuma);
        }
        if (haloMeshRef.current && haloMatRef.current) {
          haloMeshRef.current.visible = true;
          haloMatRef.current.opacity = smoothFm * 0.46;
        }
      } else {
        grp.position.copy(_basePos);
        grp.quaternion.copy(_restQuat);
        grp.scale.setScalar(baseScale);
        grp.renderOrder = isAimHovered ? 12 : 0;

        if (photoMatRef.current) {
          const neutralLuma = isHighlighted ? 1.0 : 0.92;
          photoMatRef.current.color.setRGB(neutralLuma, neutralLuma, neutralLuma);
        }
        if (haloMeshRef.current && haloMatRef.current) {
          const aimGlow = (hoverScaleRef.current - 1.0) / 0.26;
          if (aimGlow > 0.03) {
            haloMeshRef.current.visible = true;
            haloMatRef.current.opacity = aimGlow * 0.36;
          } else {
            haloMeshRef.current.visible = false;
          }
        }
      }
    });

    const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoveredRef.current = true;
      busRef.current.hoveredPhotoId = photo.id;
      document.body.style.cursor = 'pointer';
    };

    const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoveredRef.current = false;
      if (busRef.current.hoveredPhotoId === photo.id) {
        busRef.current.hoveredPhotoId = null;
      }
      document.body.style.cursor = 'auto';
    };

    const handleClick = (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onSelect(placement.index);
    };

    return (
      <group
        ref={groupRef}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        {/* Warm champagne backlight aura visible when aimed at or pinched in 3D */}
        <mesh ref={haloMeshRef} geometry={HALO_GEO} position={[0, 0, -0.09]} visible={false}>
          <meshBasicMaterial
            ref={haloMatRef}
            map={haloTex}
            color={theme.pedestal.ring}
            transparent
            opacity={0}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>

        {/* 1. Pure neutral white Polaroid bevel frame */}
        <mesh geometry={FRAME_GEO} position={[0, 0, -0.025]}>
          <meshPhysicalMaterial
            color={theme.polaroid.frameTint}
            roughness={0.34}
            metalness={0.12}
            clearcoat={0.45}
            clearcoatRoughness={0.28}
            envMapIntensity={0.55}
          />
        </mesh>

        {/* 2. Front crisp photo surface: 100% original colors (no lighting tint, no fog, no tone-map filter) */}
        <mesh geometry={PHOTO_GEO} position={[0, 0, 0.005]}>
          {texture ? (
            <meshBasicMaterial
              ref={photoMatRef}
              key={`photo-${texture.uuid}`}
              color="#ebebeb"
              map={texture}
              toneMapped={false}
              fog={false}
            />
          ) : (
            <meshBasicMaterial
              key="photo-placeholder"
              color="#f8f6f2"
              toneMapped={false}
              fog={false}
            />
          )}
        </mesh>

        {/* Soft matte backplate */}
        <mesh geometry={PHOTO_GEO} position={[0, 0, -0.05]} rotation={[0, Math.PI, 0]}>
          <meshStandardMaterial
            color={theme.pedestal.surface}
            roughness={0.48}
            metalness={0.24}
          />
        </mesh>

        {/* 3. Delicate champagne clasp ring on top edge */}
        <mesh geometry={CLASP_GEO} position={[0, 0.72, -0.02]}>
          <meshStandardMaterial
            color={theme.pedestal.ring}
            metalness={0.65}
            roughness={0.28}
            envMapIntensity={0.65}
          />
        </mesh>
      </group>
    );
  }
);

SinglePolaroid.displayName = 'SinglePolaroid';

interface PolaroidsProps {
  photos: PhotoItem[];
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
  onSelectPhoto: (index: number) => void;
}

export const Polaroids: React.FC<PolaroidsProps> = ({
  photos,
  busRef,
  theme,
  onSelectPhoto,
}) => {
  const { gl } = useThree();
  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  const visiblePhotos = useMemo(() => photos.slice(0, 120), [photos]);
  const placements = useMemo(
    () => generatePolaroidLayout(visiblePhotos.length),
    [visiblePhotos.length]
  );

  const cardGroupsRef = useRef<Array<THREE.Group | null>>([]);

  useEffect(() => {
    cardGroupsRef.current.length = visiblePhotos.length;
    if (
      busRef.current.gestureHoveredIndex !== null &&
      busRef.current.gestureHoveredIndex >= visiblePhotos.length
    ) {
      busRef.current.gestureHoveredIndex = null;
    }
    if (
      busRef.current.gestureFocusedIndex !== null &&
      busRef.current.gestureFocusedIndex >= visiblePhotos.length
    ) {
      busRef.current.gestureFocusedIndex = null;
    }
  }, [visiblePhotos.length, busRef]);

  const registerGroup = useMemo(
    () => (index: number, group: THREE.Group | null) => {
      cardGroupsRef.current[index] = group;
    },
    []
  );

  // Orchestrate Video 2 Spatial Hand Aiming & Pinch-to-Grab Photo Inspection
  useFrame(({ camera }) => {
    const bus = busRef.current;
    const total = visiblePhotos.length;

    if (total === 0 || bus.lightboxOpen || bus.growthProgress < 0.35) {
      bus.gestureHoveredIndex = null;
      bus.gestureFocusedIndex = null;
      return;
    }

    if (!bus.handDetected) {
      bus.gestureHoveredIndex = null;
      bus.gestureFocusedIndex = null;
      bus.handSwipeDir = 0;
      return;
    }

    const grabActive = bus.handPinching || bus.handPointing;

    // Helper: find best front-facing Polaroid closest to handAimPos in screen NDC
    const findBestAimedCard = (maxRadius: number): number | null => {
      let bestIdx: number | null = null;
      let bestScore = maxRadius;

      for (let i = 0; i < total; i++) {
        const grp = cardGroupsRef.current[i];
        if (!grp || !grp.visible) continue;

        grp.getWorldPosition(_worldPos);
        _ndc.copy(_worldPos).project(camera);
        if (_ndc.z < -1 || _ndc.z > 1) continue;

        // On formed tree, ignore cards facing away on the back side of the cone
        if (bus.progress > 0.6) {
          grp.getWorldQuaternion(_worldQuat);
          _cardNormal.set(0, 0, 1).applyQuaternion(_worldQuat);
          _toCam.subVectors(camera.position, _worldPos).normalize();
          if (_cardNormal.dot(_toCam) < 0.08) continue;
        }

        const screenDist = Math.hypot(_ndc.x - bus.handAimPos.x, _ndc.y - bus.handAimPos.y);
        const camDist = _worldPos.distanceTo(camera.position);
        const score = screenDist + camDist * 0.006;

        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      return bestIdx;
    };

    if (!grabActive) {
      // 1. Free Spatial Aiming Mode: highlight the Polaroid under the hand star cursor
      bus.gestureFocusedIndex = null;
      bus.gestureHoveredIndex = findBestAimedCard(0.42);
    } else {
      // 2. Pinch-to-Grab Mode: pull the aimed Polaroid smoothly to 3D hero center!
      if (bus.gestureFocusedIndex === null) {
        const targetIdx =
          bus.gestureHoveredIndex !== null
            ? bus.gestureHoveredIndex
            : findBestAimedCard(Infinity) ?? 0;

        bus.gestureFocusedIndex = targetIdx;
        bus.gestureHoveredIndex = targetIdx;
        bus.handSwipeDir = 0;
        frozenAudioService.playPhotoFocusChime();
      } else if (bus.handSwipeDir !== 0) {
        // Brisk left/right flick while holding pinch cycles to next/previous photo
        const dir = bus.handSwipeDir;
        bus.handSwipeDir = 0;
        const step = dir < 0 ? 1 : -1;
        const nextIdx = (bus.gestureFocusedIndex + step + total) % total;
        bus.gestureFocusedIndex = nextIdx;
        bus.gestureHoveredIndex = nextIdx;
        frozenAudioService.playPhotoFocusChime();
      }
    }
  });

  return (
    <group>
      {visiblePhotos.map((photo, idx) => (
        <SinglePolaroid
          key={photo.id}
          photo={photo}
          placement={placements[idx]}
          busRef={busRef}
          theme={theme}
          maxAnisotropy={maxAnisotropy}
          registerGroup={registerGroup}
          onSelect={onSelectPhoto}
        />
      ))}
    </group>
  );
};