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
const _cardNormal = new THREE.Vector3();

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
  onSelect: (index: number) => void;
}

const SinglePolaroid: React.FC<SinglePolaroidProps> = React.memo(
  ({ photo, placement, busRef, theme, maxAnisotropy, onSelect }) => {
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

      // Pointer hover highlight (disabled while automatic sequential gesture showcase is active)
      const isHighlighted =
        hoveredRef.current && !bus.dualIndexTouching && bus.gestureFocusedIndex === null;

      const targetHover = isHighlighted ? 1.26 : 1.0;
      hoverScaleRef.current = THREE.MathUtils.damp(hoverScaleRef.current, targetHover, 10, delta);
      const baseScale =
        placement.cardScale * (0.88 + 0.12 * eased) * hoverScaleRef.current * growthGate;

      // 2. Orientation:
      // - On formed tree (eased = 1): tangential outward along cone mantle
      // - In unleashed nebula (eased = 0): gently billboarded toward camera so all floating photos stay readable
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

      // Subtle forward lift toward viewer when highlighted by mouse pointer
      if (hoverScaleRef.current > 1.01) {
        const lift = (hoverScaleRef.current - 1.0) * 1.65;
        _cardNormal.set(0, 0, 1).applyQuaternion(_restQuat);
        _basePos.addScaledVector(_cardNormal, lift);
      }

      // 3. Sequential Showcase 3D Fly-To-Camera Hero Zoom (keeps background scattered nebula rotating nonstop!)
      const isGestureFocused = bus.gestureFocusedIndex === placement.index && !bus.lightboxOpen;
      focusMixRef.current = THREE.MathUtils.damp(
        focusMixRef.current,
        isGestureFocused ? 1 : 0,
        isGestureFocused ? 8.6 : 7.8,
        delta
      );

      const fm = focusMixRef.current;
      if (fm > 0.002) {
        _camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

        const showcaseDist = 5.35;
        const floatY = 0.18 + Math.sin(t * 1.45) * 0.024;
        _heroWorldPos
          .copy(camera.position)
          .addScaledVector(_camFwd, showcaseDist)
          .addScaledVector(_camUp, floatY);

        grp.parent.worldToLocal(_heroWorldPos);

        // Serene gallery poise directly facing the orbiting camera
        _inspectEuler.set(0, Math.sin(t * 0.85) * 0.018, 0);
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
        grp.renderOrder = 0;

        if (photoMatRef.current) {
          const neutralLuma = isHighlighted ? 1.0 : 0.92;
          photoMatRef.current.color.setRGB(neutralLuma, neutralLuma, neutralLuma);
        }
        if (haloMeshRef.current && haloMatRef.current) {
          const hoverGlow = (hoverScaleRef.current - 1.0) / 0.26;
          if (hoverGlow > 0.03) {
            haloMeshRef.current.visible = true;
            haloMatRef.current.opacity = hoverGlow * 0.36;
          } else {
            haloMeshRef.current.visible = false;
          }
        }
      }
    });

    const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      hoveredRef.current = true;
      if (!busRef.current.dualIndexTouching && busRef.current.gestureFocusedIndex === null) {
        busRef.current.hoveredPhotoId = photo.id;
      }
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

  // Sequential Dual-Index Showcase State Machine:
  // Zoom & pause 2.0s (+ ~0.34s smooth fly-in) -> Return & hold shrunk 1.0s (+ ~0.36s smooth fly-back) -> Next photo
  const showcaseRef = useRef<{
    active: boolean;
    phase: 'ZOOMED' | 'RESTING';
    elapsed: number;
    currentIndex: number;
  }>({
    active: false,
    phase: 'ZOOMED',
    elapsed: 0,
    currentIndex: 0,
  });

  useEffect(() => {
    if (visiblePhotos.length === 0) {
      showcaseRef.current.currentIndex = 0;
      busRef.current.gestureFocusedIndex = null;
      return;
    }
    if (showcaseRef.current.currentIndex >= visiblePhotos.length) {
      showcaseRef.current.currentIndex = 0;
    }
    if (
      busRef.current.gestureFocusedIndex !== null &&
      busRef.current.gestureFocusedIndex >= visiblePhotos.length
    ) {
      busRef.current.gestureFocusedIndex = null;
    }
  }, [visiblePhotos.length, busRef]);

  useFrame((_, delta) => {
    const bus = busRef.current;
    const total = visiblePhotos.length;
    const showcase = showcaseRef.current;

    // Hard Premise: Photos can NEVER be gesture-zoomed when formed into a tree or on a closed fist.
    // Gesture showcase is strictly gated to the scattered nebula state + Dual-Hand Index Fingertip Touch.
    const isNebulaScattered =
      bus.growthProgress >= 0.92 &&
      bus.progress < 0.45 &&
      (bus.handOpen || bus.manualExploded || bus.pointerHoldExplode);

    const canRunShowcase =
      total > 0 &&
      !bus.lightboxOpen &&
      isNebulaScattered &&
      bus.handDetected &&
      bus.dualIndexTouching;

    if (!canRunShowcase) {
      if (showcase.active) {
        if (showcase.phase === 'ZOOMED' && total > 0) {
          showcase.currentIndex = (showcase.currentIndex + 1) % total;
        }
        showcase.active = false;
        showcase.phase = 'ZOOMED';
        showcase.elapsed = 0;
      }
      bus.gestureFocusedIndex = null;
      return;
    }

    const dt = Math.min(delta, 0.08);

    // 0.34s smooth fly-in + full 2.00s stationary zoomed display = 2.34s
    const ZOOM_HOLD_DURATION = 2.34;
    // 0.36s smooth fly-back + full 1.00s stationary shrunk nebula pause = 1.36s
    const SHRUNK_REST_DURATION = 1.36;

    if (!showcase.active) {
      showcase.active = true;
      showcase.phase = 'ZOOMED';
      showcase.elapsed = 0;
      showcase.currentIndex = showcase.currentIndex % total;
      bus.gestureFocusedIndex = showcase.currentIndex;
      frozenAudioService.playPhotoFocusChime();
      return;
    }

    showcase.elapsed += dt;

    if (showcase.phase === 'ZOOMED') {
      bus.gestureFocusedIndex = showcase.currentIndex;
      if (showcase.elapsed >= ZOOM_HOLD_DURATION) {
        showcase.phase = 'RESTING';
        showcase.elapsed = 0;
        showcase.currentIndex = (showcase.currentIndex + 1) % total;
        bus.gestureFocusedIndex = null;
      }
    } else {
      bus.gestureFocusedIndex = null;
      if (showcase.elapsed >= SHRUNK_REST_DURATION) {
        showcase.phase = 'ZOOMED';
        showcase.elapsed = 0;
        bus.gestureFocusedIndex = showcase.currentIndex;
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
          onSelect={onSelectPhoto}
        />
      ))}
    </group>
  );
};