import { Vector3 } from 'three';
import { TreeParticle } from '../types';

export const TREE_HEIGHT = 12.6;
export const TREE_BASE_RADIUS = 4.9;
export const TREE_BASE_Y = -5.4;

/**
 * Detect software WebGL renderers (SwiftShader, llvmpipe, etc.) from GPU renderer string.
 * Used strictly to scale rendering cost (DPR, post-processing, transmission) without changing scene content.
 */
export const detectSoftwareWebGL = (): boolean => {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const rendererStr = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
};

/**
 * Compute natural layered spruce silhouette radius at normalized height yNorm in [0, 1].
 * Creates realistic tiered evergreen boughs with subtle radial scallops rather than a rigid cone.
 */
export const getTreeRadiusAt = (yNorm: number, angle: number): number => {
  const clamped = Math.max(0, Math.min(1, yNorm));
  // Tapered silhouette with gentle graceful curve
  const baseEnvelope = Math.pow(1 - clamped, 0.92) * TREE_BASE_RADIUS;

  // 8 organic bough tiers cascading down
  const tierCount = 8.0;
  const tierPhase = (clamped * tierCount) % 1.0;
  // Each tier flares outward near its bottom edge and tucks in slightly beneath the next tier
  const tierFlare = 0.78 + 0.34 * Math.pow(1 - tierPhase, 0.72);

  // Subtle branch lobes around circumference
  const branchLobes = 6 + Math.floor((1 - clamped) * 5);
  const scallop = 1.0 + 0.1 * Math.sin(angle * branchLobes + Math.floor(clamped * tierCount) * 1.3);

  // Keep tip sleek near the star topper
  const tipSmooth = clamped > 0.88 ? 1 - ((clamped - 0.88) / 0.12) * 0.35 : 1;

  return Math.max(0.08, baseEnvelope * tierFlare * scallop * tipSmooth);
};

/**
 * Generates a 38,000-particle GitHub-inspired layered stardust Christmas tree:
 * - Dual interlocking champagne-gold & sakura spiral light-chain garlands (colorIndex 4)
 * - Lush tiered bough silhouette with outer frost fringes & stardust sparkles (colorIndex 1-3)
 * - Soft glowing deep-nebula inner volume for 360° sculptural richness (colorIndex 0)
 */
export const generateTreeData = (count: number): TreeParticle[] => {
  const particles: TreeParticle[] = [];
  const garlandCount = Math.floor(count * 0.18);

  for (let i = 0; i < count; i++) {
    // 1. Chaos Position: Expansive swirling cosmic galaxy shell
    const u = Math.random();
    const v = Math.random();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    const r = 10.5 + Math.pow(Math.random(), 0.68) * 14.5;
    const chaosPos = new Vector3(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.sin(phi) * Math.sin(theta) * 0.8 + 0.9,
      r * Math.cos(phi)
    );

    // 2A. Luminous Dual-Helix Spiral Garland Strands wrapping the tree silhouette
    if (i < garlandCount) {
      const strand = i % 2;
      const frac = (i + Math.random() * 0.6) / garlandCount;
      // Slightly denser near wider lower circumference
      const yNorm = 0.025 + Math.pow(frac, 0.86) * 0.955;
      const turns = strand === 0 ? 6.5 : 5.5;
      const angle = yNorm * Math.PI * 2 * turns + strand * Math.PI;

      // Smooth conic envelope just outside the lush boughs
      const baseR = Math.pow(Math.max(0, 1 - yNorm), 0.9) * (TREE_BASE_RADIUS * 0.95) + 0.16;
      const scatterR = (Math.random() - 0.5) * 0.28;
      const scatterY = (Math.random() - 0.5) * 0.22;
      const rad = Math.max(0.08, baseR + scatterR);

      const targetPos = new Vector3(
        Math.cos(angle) * rad,
        TREE_BASE_Y + yNorm * TREE_HEIGHT + scatterY,
        Math.sin(angle) * rad
      );

      particles.push({
        id: i,
        chaosPos,
        targetPos,
        colorIndex: 4, // Warm champagne-gold & rose-gold garland starlight
        speed: 0.55 + Math.random() * 0.95,
        scale: 0.72 + Math.random() * 0.78,
        phase: Math.random() * Math.PI * 2,
        tierFactor: yNorm,
      });
      continue;
    }

    // 2B. Lush Layered Stardust Pine Boughs
    const yNorm = 1 - Math.sqrt(1 - Math.random() * 0.99);
    const angle = Math.random() * Math.PI * 2;
    const maxR = getTreeRadiusAt(yNorm, angle);

    const rollLayer = Math.random();
    let radialFraction: number;
    if (rollLayer < 0.74) {
      // Rich sculpted outer bough mantle
      radialFraction = 0.66 + Math.random() * 0.36;
    } else {
      // Soft glowing inner nebula volume
      radialFraction = Math.pow(Math.random(), 0.58) * 0.68;
    }

    const radius = maxR * radialFraction;
    const droop = radialFraction > 0.72 ? -0.38 * (radialFraction - 0.72) * (1 - yNorm * 0.55) : 0;

    const targetPos = new Vector3(
      Math.cos(angle) * radius + (Math.random() - 0.5) * 0.18,
      TREE_BASE_Y + yNorm * TREE_HEIGHT + droop + (Math.random() - 0.5) * 0.18,
      Math.sin(angle) * radius + (Math.random() - 0.5) * 0.18
    );

    let colorIndex = 0;
    const sparkleRoll = Math.random();
    if (sparkleRoll > 0.88 && radialFraction > 0.74) {
      colorIndex = 3; // Outer stardust diamond sparkle
    } else if (radialFraction > 0.82 || yNorm > 0.84) {
      colorIndex = 2; // Luminous frosted sakura / ice tip
    } else if (radialFraction > 0.45) {
      colorIndex = 1; // Mid bough rose-violet stardust
    } else {
      colorIndex = 0; // Deep velvety inner core
    }

    particles.push({
      id: i,
      chaosPos,
      targetPos,
      colorIndex,
      speed: 0.45 + Math.random() * 1.15,
      scale: colorIndex === 3 ? 0.85 + Math.random() * 0.72 : 0.44 + Math.random() * 0.62,
      phase: Math.random() * Math.PI * 2,
      tierFactor: yNorm,
    });
  }

  return particles;
};

export interface PolaroidPlacement {
  index: number;
  chaosPos: Vector3;
  targetPos: Vector3;
  targetYaw: number;
  targetTilt: number;
  cardScale: number;
  phase: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~137.508 deg

/**
 * Golden-angle Fibonacci cone spiral layout that fits ALL photos from a user's folder
 * evenly across the tree's outer mantle with area-proportional vertical spacing and dynamic scale.
 */
export const generatePolaroidLayout = (count: number): PolaroidPlacement[] => {
  if (count <= 0) return [];
  const placements: PolaroidPlacement[] = [];

  // Adaptive scale: grand polaroids for small sets, crisp jewel-like gallery for 50-120+ photos
  let cardScale = 0.92;
  if (count > 80) cardScale = 0.44;
  else if (count > 50) cardScale = 0.52;
  else if (count > 30) cardScale = 0.62;
  else if (count > 18) cardScale = 0.74;
  else if (count > 12) cardScale = 0.84;

  // Slightly increase radial clearance for dense photo collections so frames sit cleanly outside needles
  const radialOffset = count > 40 ? 0.42 : 0.34;

  for (let i = 0; i < count; i++) {
    // Fraction from bottom (0) to upper boughs (1), leaving room for pedestal and star topper
    const t = (i + 0.5) / count;
    // Area-proportional mapping: bottom has larger circumference so holds more photos naturally
    const minY = 0.08;
    const maxY = 0.84;
    const areaNorm = 1 - Math.sqrt(1 - t * 0.92);
    const yNorm = minY + areaNorm * (maxY - minY);

    const angle = i * GOLDEN_ANGLE;
    const surfaceR = getTreeRadiusAt(yNorm, angle) + radialOffset;
    const y = TREE_BASE_Y + yNorm * TREE_HEIGHT;

    const targetPos = new Vector3(
      Math.cos(angle) * surfaceR,
      y,
      Math.sin(angle) * surfaceR
    );

    // Face cleanly outward from tree axis, with subtle upward tilt matching the cone slope
    const targetYaw = Math.atan2(targetPos.x, targetPos.z);
    const targetTilt = -0.18; // Slight upward glance toward the viewer

    // Expansive orbital gallery ring when unleashed into stardust chaos!
    // Arranging photos in a majestic floating spiral nebula makes them viewable even when exploded
    const chaosOrbitR = 7.8 + (i % 5) * 1.45 + Math.sin(i * 1.7) * 0.6;
    const chaosAngle = i * GOLDEN_ANGLE * 1.15;
    const chaosY = ((t - 0.5) * 10.5) + Math.cos(i * 2.1) * 0.8;
    const chaosPos = new Vector3(
      Math.cos(chaosAngle) * chaosOrbitR,
      chaosY + 0.6,
      Math.sin(chaosAngle) * chaosOrbitR
    );

    placements.push({
      index: i,
      chaosPos,
      targetPos,
      targetYaw,
      targetTilt,
      cardScale,
      phase: (i * 0.73) % (Math.PI * 2),
    });
  }

  return placements;
};
