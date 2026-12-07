import { Vector3 } from 'three';
import { TreeParticle } from '../types';

export const TREE_HEIGHT = 12.6;
export const TREE_BASE_RADIUS = 4.65;
export const TREE_BASE_Y = -5.4;

/**
 * Detect software WebGL renderers (SwiftShader, llvmpipe, etc.) from GPU renderer string.
 * Used strictly to scale rendering cost (DPR, post-processing) without changing scene content.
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
 * Smooth haute-couture conical spiral silhouette envelope at normalized height yNorm in [0, 1].
 * Gently flares toward the base and tapers gracefully to a slender diamond-dust spire at the star apex.
 */
export const getTreeRadiusAt = (yNorm: number, angle: number): number => {
  const clamped = Math.max(0, Math.min(1, yNorm));
  // Graceful slightly-flared couture cone curve
  const baseEnvelope = Math.pow(1 - clamped, 0.94) * TREE_BASE_RADIUS;
  // Subtle organic spiral undulation matching the 5.2-turn ribbon wrap
  const spiralRipple = 1.0 + 0.045 * Math.sin(clamped * Math.PI * 2 * 5.2 - angle);
  return Math.max(0.06, baseEnvelope * spiralRipple);
};

/**
 * Generates a 60,000-particle pure translucent diamond-dust Christmas tree:
 * - 46% Primary 5.2-turn luminous pearl-blush tulle spiral ribbon with crisp glowing edge hems (colorIndex 4)
 * - 15% Secondary counter-phased champagne-gold diamond filigree lace thread (colorIndex 3)
 * - 39% Gossamer translucent inner conical stardust veil & surface micro-glints (colorIndex 0, 1, 2)
 * Zero solid opaque core so back-side spiral turns shine delicately through the front silhouette.
 */
export const generateTreeData = (count: number): TreeParticle[] => {
  const particles: TreeParticle[] = [];
  const primaryRibbonCount = Math.floor(count * 0.46);
  const goldFiligreeCount = Math.floor(count * 0.15);
  const ribbonEnd = primaryRibbonCount + goldFiligreeCount;

  const PRIMARY_TURNS = 5.2;
  const FILIGREE_TURNS = 4.9;

  for (let i = 0; i < count; i++) {
    // 1. Chaos Position: Expansive swirling cosmic diamond galaxy shell
    const u = Math.random();
    const v = Math.random();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    const chaosR = 10.2 + Math.pow(Math.random(), 0.65) * 15.0;
    const chaosPos = new Vector3(
      chaosR * Math.sin(phi) * Math.cos(theta),
      chaosR * Math.sin(phi) * Math.sin(theta) * 0.78 + 0.8,
      chaosR * Math.cos(phi)
    );

    // 2A. Primary 5.2-Turn Translucent Pearl-Blush Tulle Spiral Ribbon
    if (i < primaryRibbonCount) {
      const frac = (i + Math.random()) / primaryRibbonCount;
      // Area-weighted vertical distribution: denser on wider lower sweeps, delicate toward spire
      const yNorm = 0.015 + (1 - Math.pow(1 - frac, 0.68)) * 0.968;
      const angle = yNorm * Math.PI * 2 * PRIMARY_TURNS;

      // Wide sweeping tulle ribbon height tapering smoothly from base to tip
      const ribbonHeight = (0.48 * (1 - yNorm * 0.72) + 0.07);
      // Edge-biased distribution creates unmistakable glowing couture silk seams
      const uEdge = Math.random() * 2 - 1; // [-1, 1]
      const biasedEdge = Math.sign(uEdge) * Math.pow(Math.abs(uEdge), 0.56);
      const isHem = Math.abs(biasedEdge) > 0.72;

      const coneR = Math.pow(Math.max(0, 1 - yNorm), 0.94) * (TREE_BASE_RADIUS * 0.97) + 0.06;
      // Subtle radial flare at the lower hem of each ribbon turn like flowing silk tulle
      const hemFlare = (1 - biasedEdge) * 0.16 * (1 - yNorm * 0.65);
      const radialThickness = (Math.random() - 0.5) * (isHem ? 0.07 : 0.14) * (1 - yNorm * 0.45);
      const rad = Math.max(0.05, coneR + hemFlare + radialThickness);

      const yPos =
        TREE_BASE_Y +
        yNorm * TREE_HEIGHT +
        biasedEdge * ribbonHeight +
        (Math.random() - 0.5) * 0.035;

      const targetPos = new Vector3(Math.cos(angle) * rad, yPos, Math.sin(angle) * rad);

      particles.push({
        id: i,
        chaosPos,
        targetPos,
        colorIndex: 4, // Luminous pearl-blush tulle ribbon
        speed: 0.55 + Math.random() * 0.95,
        scale: isHem ? 0.68 + Math.random() * 0.72 : 0.36 + Math.random() * 0.48,
        phase: Math.random() * Math.PI * 2,
        tierFactor: yNorm,
      });
      continue;
    }

    // 2B. Counter-Phased Champagne-Gold Diamond Filigree Micro-Ribbon
    if (i < ribbonEnd) {
      const localIdx = i - primaryRibbonCount;
      const frac = (localIdx + Math.random()) / goldFiligreeCount;
      const yNorm = 0.02 + (1 - Math.pow(1 - frac, 0.72)) * 0.96;
      const angle = yNorm * Math.PI * 2 * FILIGREE_TURNS + Math.PI * 0.85;

      const coneR = Math.pow(Math.max(0, 1 - yNorm), 0.94) * (TREE_BASE_RADIUS * 0.93) + 0.08;
      const scatterR = (Math.random() - 0.5) * 0.16 * (1 - yNorm * 0.4);
      const scatterY = (Math.random() - 0.5) * 0.19 * (1 - yNorm * 0.55);
      const rad = Math.max(0.05, coneR + scatterR);

      const targetPos = new Vector3(
        Math.cos(angle) * rad,
        TREE_BASE_Y + yNorm * TREE_HEIGHT + scatterY,
        Math.sin(angle) * rad
      );

      particles.push({
        id: i,
        chaosPos,
        targetPos,
        colorIndex: 3, // Champagne-gold & diamond pinpoint glint
        speed: 0.6 + Math.random() * 0.9,
        scale: 0.48 + Math.random() * 0.76,
        phase: Math.random() * Math.PI * 2,
        tierFactor: yNorm,
      });
      continue;
    }

    // 2C. Gossamer Translucent Conical Dust Veil & Floating Diamond Specks
    const yNorm = 1 - Math.pow(1 - Math.random() * 0.992, 0.54);
    const angle = Math.random() * Math.PI * 2;
    const coneR = Math.pow(Math.max(0, 1 - yNorm), 0.94) * (TREE_BASE_RADIUS * 0.94);

    // Predominantly hollow translucent shell (0.72..1.02) + ultra-sparse interior dust
    const shellRoll = Math.random();
    let radialFraction: number;
    if (shellRoll < 0.76) {
      radialFraction = 0.74 + Math.random() * 0.28;
    } else if (shellRoll < 0.94) {
      radialFraction = 0.34 + Math.random() * 0.42;
    } else {
      // Delicate halo stardust drifting slightly outside the cone
      radialFraction = 1.0 + Math.random() * 0.18;
    }

    const radius = Math.max(0.04, coneR * radialFraction);
    const targetPos = new Vector3(
      Math.cos(angle) * radius + (Math.random() - 0.5) * 0.12,
      TREE_BASE_Y + yNorm * TREE_HEIGHT + (Math.random() - 0.5) * 0.14,
      Math.sin(angle) * radius + (Math.random() - 0.5) * 0.12
    );

    let colorIndex = 0;
    const tintRoll = Math.random();
    if (tintRoll > 0.86 && radialFraction > 0.78) {
      colorIndex = 2; // Frost-pearl veil shimmer
    } else if (radialFraction > 0.62) {
      colorIndex = 1; // Soft misty-rose translucent dust
    } else {
      colorIndex = 0; // Whisper-deep obsidian-mauve inner dust
    }

    particles.push({
      id: i,
      chaosPos,
      targetPos,
      colorIndex,
      speed: 0.42 + Math.random() * 1.15,
      scale: colorIndex === 2 ? 0.52 + Math.random() * 0.58 : 0.28 + Math.random() * 0.42,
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
 * evenly across the tree's luminous outer spiral with area-proportional vertical spacing and dynamic scale.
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

  const radialOffset = count > 40 ? 0.42 : 0.34;

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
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

    const targetYaw = Math.atan2(targetPos.x, targetPos.z);
    const targetTilt = -0.16;

    const chaosOrbitR = 7.8 + (i % 5) * 1.45 + Math.sin(i * 1.7) * 0.6;
    const chaosAngle = i * GOLDEN_ANGLE * 1.15;
    const chaosY = (t - 0.5) * 10.5 + Math.cos(i * 2.1) * 0.8;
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
