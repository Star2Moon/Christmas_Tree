import { Vector3 } from 'three';

export enum TreeState {
  FORMED = 'FORMED',
  CHAOS = 'CHAOS',
}

export type ThemeId = 'romance' | 'volt' | 'frozen';
export type TopperStyle = 'lightning' | 'star';

export interface TreeParticle {
  id: number;
  chaosPos: Vector3;
  targetPos: Vector3;
  colorIndex: number; // 0: deep, 1: mid, 2: frost/light, 3: sparkle/accent, 4: golden spiral garland
  speed: number;
  scale: number;
  phase: number;
  tierFactor: number;
}

export interface PhotoItem {
  id: string;
  title: string;
  subtitle?: string;
  fullUrl: string;
  aspectRatio: number;
  isObjectUrl: boolean;
  isDefault?: boolean;
}

export interface HandGestureState {
  detected: boolean;
  isOpen: boolean;
  isPinching: boolean;
  isPointing: boolean;
  swipeVelocityX?: number;
  focusedPhotoIndex?: number | null;
  hoveredPhotoIndex?: number | null;
  handPosition: { x: number; y: number };
  aimPosition: { x: number; y: number };
  opennessRatio?: number;
}

/**
 * Shared mutable animation & audio-reactivity bus driven inside useFrame (zero React re-renders at 60fps).
 */
export interface AnimationBus {
  growthProgress: number; // 0 -> 1 opening spiral-comet growth progress
  introReplayNonce: number; // Incremented to replay the opening spiral growth ritual
  progress: number; // 0 = Unleashed stardust galaxy, 1 = Formed crystal tree
  targetProgress: number;
  manualExploded: boolean;
  pointerHoldExplode: boolean;
  handDetected: boolean;
  handOpen: boolean;
  handPinching: boolean; // Thumb + index pinch -> grab & zoom aimed Polaroid
  handPinchStrength: number; // 0..1 continuous thumb-index proximity for cursor feedback
  handPointing: boolean; // Legacy/fallback single index finger state
  handPosition: { x: number; y: number }; // Mirrored palm center (-1..1)
  handAimPos: { x: number; y: number }; // Mirrored thumb-index midpoint NDC (-1..1) for spatial aiming
  handPendingDeltaX: number; // Accumulated horizontal palm delta consumed inside useFrame
  handVelocityX: number; // Smoothed horizontal swipe velocity (normalized units/sec)
  handSwipeDir: -1 | 0 | 1; // One-shot left/right flick event for photo switching
  gestureHoveredIndex: number | null; // Polaroid pre-selected under hand aiming cursor
  gestureFocusedIndex: number | null; // Active 3D pinched/zoomed Polaroid index
  lightboxOpen: boolean; // Suspends 3D gesture focus when fullscreen lightbox is open
  autoRotate: boolean;
  userOrbiting: boolean;
  hoveredPhotoId: string | null;
  audioPlaying: boolean; // True when music (local track or built-in ballad) is actively playing
  audioEnergy: number; // 0..1 smooth overall audio loudness
  audioBass: number; // 0..1 punchy low-end energy (20-250 Hz)
  audioMid: number; // 0..1 vocal & chord mid-band energy (250-2000 Hz)
  audioHigh: number; // 0..1 treble & shimmer high-band energy (2000-8500 Hz)
  audioBassOnset: number; // 0..1 instantaneous low-end beat transient
  audioMidOnset: number; // 0..1 instantaneous mid-band vocal/chord transient
  audioHighOnset: number; // 0..1 instantaneous high-band chime/cymbal transient
  audioChorus: number; // 0..1 macro verse-to-chorus intensity envelope
  fireworkBurstNonce: number; // Incremented on manual/encore firework volley triggers
}

export interface TreeThemeConfig {
  id: ThemeId;
  name: string;
  subtitle: string;
  swatch: [string, string, string];
  scene: {
    background: string;
    fogColor: string;
    fogDensity: number;
    ambientColor: string;
    hemiSky: string;
    hemiGround: string;
    keyLightColor: string;
    rimLightColor: string;
    coreLightColor: string;
  };
  sky: {
    zenith: string;
    mid: string;
    horizon: string;
    cloudTint: string;
    auroraPrimary: string;
    auroraSecondary: string;
    skylineColor: string;
    skylineGlow: string;
  };
  concert: {
    lightstickPrimary: string;
    lightstickSecondary: string;
    lightstickAccent: string;
    beamPrimary: string;
    beamSecondary: string;
  };
  treeCore: {
    baseColor: string;
    frostEmissive: string;
    trimColor: string;
    sheenColor: string;
  };
  foliage: {
    deep: string;
    mid: string;
    frost: string;
    sparkle: string;
  };
  ornaments: {
    crystalPalette: string[];
    baublePalette: string[];
    boxPalette: string[];
    lightPalette: string[];
    metalness: number;
    roughness: number;
  };
  ribbon: {
    primary: string;
    secondary: string;
    emissive: string;
  };
  star: {
    core: string;
    crystal: string;
    halo: string;
  };
  pedestal: {
    surface: string;
    ring: string;
    secondaryRing: string;
    glow: string;
  };
  snow: {
    color: string;
    accent: string;
    petalColor: string;
  };
  polaroid: {
    frameTint: string;
    borderAccent: string;
    ticketAccent: string;
    captionColor: string;
    stampText: string;
  };
  ui: {
    accent: string;
    accentText: string;
    surfaceBg: string;
    borderColor: string;
    titleColor: string;
    mutedText: string;
  };
}

export const COLORS = {
  EMERALD_DEEP: '#00281F',
  EMERALD_LIGHT: '#006B3C',
  GOLD_HIGH: '#FFD700',
  GOLD_MUTED: '#C5A059',
  RED_VELVET: '#800020',
  WHITE_WARM: '#FFFDD0',
  ICE_DEEP: '#0A2540',
  ICE_CRYSTAL: '#7DD3FC',
  ICE_FROST: '#F0F9FF',
  ROMANCE_PINK: '#F472B6',
};