import React, { useRef, useMemo, useState, useEffect } from 'react';
import { useFrame, useThree, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, PhotoItem, TreeThemeConfig } from '../types';
import { generatePolaroidLayout, PolaroidPlacement } from '../utils/geometry';
import { createPolaroidCardTexture } from '../services/photoLoaderService';
import { frozenAudioService } from '../services/audioService';

// Shared geometries across all polaroid instances (minimizes GPU memory even with 120 photos)
const FRAME_GEO = new THREE.BoxGeometry(1.16, 1.38, 0.045);
const PHOTO_GEO = new THREE.PlaneGeometry(1.08, 1.29);
const CLASP_GEO = new THREE.TorusGeometry(0.075, 0.015, 8, 18);
const HALO_GEO = new THREE.PlaneGeometry(1.85, 2.15);

// Reusable scratch math objects (zero allocations per frame)
const _basePos = new THREE.Vector3();
const _heroWorldPos = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _baseEuler = new THREE.Euler();
const _baseQuat = new THREE.Quaternion();
const _parentQuat = new THREE.Quaternion();
const _heroLocalQuat = new THREE.Quaternion();
const _worldPos = new THREE.Vector3();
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
    grad.addColorStop(0.0, 'rgba(255, 232, 244, 0.92)');
    grad.addColorStop(0.45, 'rgba(244, 152, 206, 0.42)');
    grad.addColorStop(0.78, 'rgba(186, 230, 253, 0.14)');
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

    useEffect(() => {
      registerGroup(placement.index, groupRef.current);
      return () => registerGroup(placement.index, null);
    }, [placement.index, registerGroup]);

    // Async staggered texture composition so loading 80+ folder photos never freezes the main thread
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
      if (!grp) return;

      const bus = busRef.current;
      const progress = bus.progress;
      const eased = 1 - Math.pow(1 - progress, 3.4);
      const t = clock.getElapsedTime();

      // 1. Base position on tree mantle or floating nebula galaxy
      _basePos.lerpVectors(placement.chaosPos, placement.targetPos, eased);
      const swayAmp = THREE.MathUtils.lerp(0.18, 0.04, eased);
      _basePos.y += Math.sin(t * 1.1 + placement.phase) * swayAmp;

      // Smooth pointer hover lift & scale
      const targetHover = hoveredRef.current && bus.gestureFocusedIndex === null ? 1.22 : 1.0;
      hoverScaleRef.current = THREE.MathUtils.damp(hoverScaleRef.current, targetHover, 9, delta);
      const baseScale = placement.cardScale * (0.85 + 0.15 * eased) * hoverScaleRef.current;

      // Base orientation
      const chaosYaw =
        Math.atan2(placement.chaosPos.x, placement.chaosPos.z) +
        Math.sin(t * 0.4 + placement.phase) * 0.25;
      const chaosTilt = Math.sin(t * 0.65 + placement.phase) * 0.16;
      const chaosRoll = Math.cos(t * 0.55 + placement.phase) * 0.12;

      const rotY = THREE.MathUtils.lerp(chaosYaw, placement.targetYaw, eased);
      const rotX = THREE.MathUtils.lerp(chaosTilt, placement.targetTilt, eased);
      const rotZ = THREE.MathUtils.lerp(chaosRoll, Math.sin(t * 1.05 + placement.phase) * 0.03, eased);

      if (hoverScaleRef.current > 1.01) {
        const lift = (hoverScaleRef.current - 1.0) * 1.8;
        _basePos.x += Math.sin(rotY) * lift;
        _basePos.z += Math.cos(rotY) * lift;
      }

      // 2. Single-Index Gesture 3D Fly-To-Camera Hero Showcase
      const isGestureFocused = bus.gestureFocusedIndex === placement.index && !bus.lightboxOpen;
      focusMixRef.current = THREE.MathUtils.damp(
        focusMixRef.current,
        isGestureFocused ? 1 : 0,
        isGestureFocused ? 7.2 : 5.8,
        delta
      );

      const fm = focusMixRef.current;
      if (fm > 0.002 && grp.parent) {
        // Compute hero showcase point cleanly centered right in front of the camera
        _camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

        const showcaseDist = 5.45;
        const floatY = 0.24 + Math.sin(t * 1.55) * 0.035;
        _heroWorldPos
          .copy(camera.position)
          .addScaledVector(_camFwd, showcaseDist)
          .addScaledVector(_camUp, floatY);

        // Transform world showcase position & camera-facing quaternion into parent (treeGroup) local space
        grp.parent.worldToLocal(_heroWorldPos);
        grp.parent.getWorldQuaternion(_parentQuat);
        _heroLocalQuat.copy(_parentQuat).invert().multiply(camera.quaternion);

        _baseEuler.set(rotX, rotY, rotZ);
        _baseQuat.setFromEuler(_baseEuler);

        // Cubic ease-in-out curve for cinematic fly-out & return arc
        const smoothFm = fm * fm * (3 - 2 * fm);
        grp.position.lerpVectors(_basePos, _heroWorldPos, smoothFm);
        grp.quaternion.copy(_baseQuat).slerp(_heroLocalQuat, smoothFm);
        grp.scale.setScalar(THREE.MathUtils.lerp(baseScale, 2.32, smoothFm));
        grp.renderOrder = fm > 0.12 ? 20 : 0;

        if (photoMatRef.current) {
          // Pure neutral 1.0 original brightness when zoomed up close (zero color shift)
          const neutralLuma = THREE.MathUtils.lerp(0.92, 1.0, smoothFm);
          photoMatRef.current.color.setRGB(neutralLuma, neutralLuma, neutralLuma);
        }
        if (haloMeshRef.current && haloMatRef.current) {
          haloMeshRef.current.visible = true;
          haloMatRef.current.opacity = smoothFm * 0.44;
        }
      } else {
        grp.position.copy(_basePos);
        grp.rotation.set(rotX, rotY, rotZ);
        grp.scale.setScalar(baseScale);
        grp.renderOrder = 0;

        if (photoMatRef.current) {
          const neutralLuma = hoveredRef.current ? 1.0 : 0.92;
          photoMatRef.current.color.setRGB(neutralLuma, neutralLuma, neutralLuma);
        }
        if (haloMeshRef.current && haloMeshRef.current.visible) {
          haloMeshRef.current.visible = false;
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
        {/* Soft dreamy backlight aura visible ONLY when zoomed forward in 3D via hand gesture */}
        <mesh ref={haloMeshRef} geometry={HALO_GEO} position={[0, 0, -0.09]} visible={false}>
          <meshBasicMaterial
            ref={haloMatRef}
            map={haloTex}
            color={theme.polaroid.borderAccent}
            transparent
            opacity={0}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>

        {/* 1. Soft pearl-rose satin bevel frame */}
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

        {/* 3. Delicate champagne-rose clasp ring on top edge */}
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

  // Display ALL photos up to a generous 120-photo real-time WebGL cap (user can still browse 100% in lightbox)
  const visiblePhotos = useMemo(() => photos.slice(0, 120), [photos]);
  const placements = useMemo(
    () => generatePolaroidLayout(visiblePhotos.length),
    [visiblePhotos.length]
  );

  const cardGroupsRef = useRef<Array<THREE.Group | null>>([]);

  // Keep group registry trimmed when user replaces folder with fewer photos
  useEffect(() => {
    cardGroupsRef.current.length = visiblePhotos.length;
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

  // Orchestrate Single-Index 3D Photo Selection & Left/Right Swipe-To-Switch inside useFrame
  useFrame(({ camera }) => {
    const bus = busRef.current;
    const total = visiblePhotos.length;

    if (total === 0 || bus.lightboxOpen) {
      if (bus.gestureFocusedIndex !== null) {
        bus.gestureFocusedIndex = null;
      }
      return;
    }

    const pointingActive = bus.handDetected && bus.handPointing;

    if (pointingActive) {
      if (bus.gestureFocusedIndex === null) {
        // Rising edge: pick the frontmost center-aligned Polaroid facing the camera right now
        let bestIdx = 0;
        let bestScore = Infinity;

        for (let i = 0; i < total; i++) {
          const grp = cardGroupsRef.current[i];
          if (!grp) continue;
          grp.getWorldPosition(_worldPos);
          const camDist = _worldPos.distanceTo(camera.position);
          _ndc.copy(_worldPos).project(camera);

          // Ignore cards behind camera
          if (_ndc.z < -1 || _ndc.z > 1) continue;

          // Strongly favor cards facing the front of the tree near screen center
          const centerDist = Math.hypot(_ndc.x * 1.18, (_ndc.y - 0.04) * 0.92);
          const score = centerDist + camDist * 0.048;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }

        bus.gestureFocusedIndex = bestIdx;
        bus.handSwipeDir = 0;
        frozenAudioService.playPhotoFocusChime();
      } else if (bus.handSwipeDir !== 0) {
        // While zoomed in: left/right hand flick smoothly cycles to next/previous Polaroid
        const dir = bus.handSwipeDir;
        bus.handSwipeDir = 0;
        // Swipe left (-1) advances to next photo (like phone gallery), swipe right (+1) goes to previous
        const step = dir < 0 ? 1 : -1;
        bus.gestureFocusedIndex = (bus.gestureFocusedIndex + step + total) % total;
        frozenAudioService.playPhotoFocusChime();
      }
    } else if (bus.gestureFocusedIndex !== null) {
      // Index finger folded/retracted -> gracefully return photo back to its slot on the tree
      bus.gestureFocusedIndex = null;
      bus.handSwipeDir = 0;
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