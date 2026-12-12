import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { AnimationBus, TreeThemeConfig } from '../types';
import { frozenAudioService } from '../services/audioService';

interface SkyCountdownBackdropProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

// Local Gregorian New Year 2027: 2027-01-01 00:00:00.000
const TARGET_NEW_YEAR_2027_MS = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();

// High-DPI power-of-2 supersampled canvas dimensions
const CANVAS_W = 1024;
const CANVAS_H = 256;

// Deep sky distance in front of camera:
// Renders on top of the sky dome (renderOrder -10), NEVER occludes any firework (renderOrder 2..5),
// shooting star (2), tree particle (0), organza bow (6), or snowflake (0), and is naturally
// depth-occluded by any opaque tree element or Polaroid.
const SKY_BACKDROP_DEPTH = 76.0;

const _camFwd = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _planePos = new THREE.Vector3();

const formatWithCommas = (value: number): string => {
  const s = Math.max(0, Math.floor(value)).toString();
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

const drawTrackedText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  startX: number,
  y: number,
  tracking: number
): number => {
  let x = startX;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + (i < text.length - 1 ? tracking : 0);
  }
  return x;
};

const measureTrackedText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  tracking: number
): number => {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    w += ctx.measureText(text[i]).width + (i < text.length - 1 ? tracking : 0);
  }
  return w;
};

/**
 * Draws the balanced two-line New Year backdrop typography onto the supersampled 2D canvas:
 * - Line 1: "Happy New Year" (Playfair Display Italic, ivory-to-champagne vertical sheen)
 * - Line 2: "距离 2027 年还有 1,676,829 秒"
 *   * Enlarged CJK serif prose + full-cap-height lining numerals (Cinzel, zero sunken oldstyle digits)
 *   * Ticking total seconds stepped up prominently in size (54px lining numerals) inside fixed tabular cells
 *   * Dynamically justified inter-group spacing so Line 2's total width aligns cleanly with Line 1!
 */
const drawSkyTypographyCanvas = (
  ctx: CanvasRenderingContext2D,
  remainingSeconds: number,
  theme: TreeThemeConfig
): void => {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  const padLeft = 44;

  ctx.save();
  ctx.shadowColor = 'rgba(2, 2, 6, 0.62)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 2;

  // 1. Line 1: "Happy New Year" (establishes exact target width for 2-line editorial balance)
  const titleY = 96;
  ctx.font = 'italic 400 84px "Playfair Display", Georgia, "Times New Roman", serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const titleGrad = ctx.createLinearGradient(0, titleY - 68, 0, titleY + 12);
  titleGrad.addColorStop(0.0, theme.ui.titleColor);
  titleGrad.addColorStop(0.58, theme.star.crystal);
  titleGrad.addColorStop(1.0, theme.pedestal.ring);
  ctx.fillStyle = titleGrad;
  ctx.globalAlpha = 0.85;

  const titleText = 'Happy New Year';
  const titleTracking = 3.8;
  let cursorX = padLeft;
  for (let i = 0; i < titleText.length; i++) {
    const ch = titleText[i];
    ctx.fillText(ch, cursorX, titleY);
    const step =
      i < titleText.length - 1 ? (ch === ' ' ? titleTracking * 1.45 : titleTracking) : 0;
    cursorX += ctx.measureText(ch).width + step;
  }
  const titleRightX = cursorX;
  const targetLineWidth = titleRightX - padLeft;

  // 2. Line 2: Full-width balanced live pure-seconds countdown
  const subY = 188;
  const proseFont = '500 41px "Noto Serif SC", "Songti SC", "Plus Jakarta Sans", serif';
  const yearFont = '600 43px "Cinzel", "Plus Jakarta Sans", Georgia, serif';
  // Prominent full-cap-height lining numerals (stepped up clearly above the 41px prose)
  const secondsFont = '600 54px "Cinzel", "Plus Jakarta Sans", Georgia, serif';

  if (remainingSeconds > 0) {
    const formattedSec = formatWithCommas(remainingSeconds);
    const digitCellW = 33.5;
    const commaCellW = 14.5;

    let secondsBlockW = 0;
    for (let i = 0; i < formattedSec.length; i++) {
      secondsBlockW += formattedSec[i] === ',' ? commaCellW : digitCellW;
    }

    const cjkBaseTracking = 2.0;
    ctx.font = proseFont;
    const wDist = measureTrackedText(ctx, '距离', cjkBaseTracking);
    const wMid = measureTrackedText(ctx, '年还有', cjkBaseTracking);
    const wUnit = ctx.measureText('秒').width;

    const yearCellW = 27.0;
    const wYear = yearCellW * 4;

    // Distribute remaining horizontal slack across the 4 group gaps & subtle CJK tracking
    // so Line 2 matches Line 1's exact outer width (locked by digit-count, zero 1s tick jitter!)
    const minGroupGap = 11.0;
    const baseTotalW = wDist + wYear + wMid + secondsBlockW + wUnit + minGroupGap * 4;
    const extraSlack = Math.max(0, targetLineWidth - baseTotalW);
    // 4 inter-group gaps absorb 76% of slack, 3 internal CJK character pairs absorb 24%
    const groupGap = minGroupGap + (extraSlack * 0.76) / 4;
    const cjkTracking = cjkBaseTracking + (extraSlack * 0.24) / 3;

    let x = padLeft + 2;

    // Group 1: "距离"
    ctx.textAlign = 'left';
    ctx.font = proseFont;
    ctx.fillStyle = theme.ui.mutedText;
    ctx.globalAlpha = 0.78;
    x = drawTrackedText(ctx, '距离', x, subY, cjkTracking);
    x += groupGap;

    // Group 2: "2027" (full-height lining numerals)
    ctx.font = yearFont;
    ctx.fillStyle = theme.ui.titleColor;
    ctx.globalAlpha = 0.84;
    ctx.textAlign = 'center';
    const yearStr = '2027';
    for (let i = 0; i < yearStr.length; i++) {
      ctx.fillText(yearStr[i], x + yearCellW * 0.5, subY);
      x += yearCellW;
    }
    x += groupGap;

    // Group 3: "年还有"
    ctx.textAlign = 'left';
    ctx.font = proseFont;
    ctx.fillStyle = theme.ui.mutedText;
    ctx.globalAlpha = 0.78;
    x = drawTrackedText(ctx, '年还有', x, subY, cjkTracking);
    x += groupGap + 2;

    // Group 4: Live Ticking Seconds (54px full-cap-height lining champagne-gold gradient numerals)
    const secGrad = ctx.createLinearGradient(0, subY - 46, 0, subY + 6);
    secGrad.addColorStop(0.0, theme.star.core);
    secGrad.addColorStop(0.45, theme.star.crystal);
    secGrad.addColorStop(1.0, theme.pedestal.ring);

    ctx.font = secondsFont;
    ctx.fillStyle = secGrad;
    ctx.globalAlpha = 0.95;
    ctx.textAlign = 'center';

    for (let i = 0; i < formattedSec.length; i++) {
      const ch = formattedSec[i];
      const cellW = ch === ',' ? commaCellW : digitCellW;
      // Slight optical lift on commas so punctuation sits cleanly along the baseline
      ctx.fillText(ch, x + cellW * 0.5, subY);
      x += cellW;
    }
    x += groupGap + 2;

    // Group 5: "秒"
    ctx.textAlign = 'left';
    ctx.font = proseFont;
    ctx.fillStyle = theme.ui.mutedText;
    ctx.globalAlpha = 0.78;
    ctx.fillText('秒', x, subY);
  } else {
    // Celebratory zero-hour greeting centered/aligned cleanly beneath Happy New Year
    ctx.font = '600 46px "Cinzel", "Noto Serif SC", serif';
    ctx.fillStyle = theme.pedestal.ring;
    ctx.globalAlpha = 0.92;
    ctx.textAlign = 'left';
    drawTrackedText(ctx, '2027 · 新年快乐', padLeft + 4, subY, 8.5);
  }

  ctx.restore();
};

export const SkyCountdownBackdrop: React.FC<SkyCountdownBackdropProps> = ({ busRef, theme }) => {
  const { gl } = useThree();
  const meshRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const lastRenderedSecRef = useRef<number | null>(null);
  const lastThemeIdRef = useRef<string>('');
  const celebratedZeroRef = useRef<boolean>(Date.now() >= TARGET_NEW_YEAR_2027_MS);

  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = CANVAS_W;
    c.height = CANVAS_H;

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    return { canvas: c, texture: tex };
  }, []);

  useEffect(() => {
    texture.anisotropy = gl.capabilities.getMaxAnisotropy();
    texture.needsUpdate = true;
  }, [gl, texture]);

  // Re-draw once Google Web Fonts (Playfair Display, Cinzel, Noto Serif SC) finish loading
  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!active) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const sec = Math.max(0, Math.floor((TARGET_NEW_YEAR_2027_MS - Date.now()) / 1000));
        drawSkyTypographyCanvas(ctx, sec, theme);
        lastRenderedSecRef.current = sec;
        lastThemeIdRef.current = theme.id;
        texture.needsUpdate = true;
      });
    }
    return () => {
      active = false;
    };
  }, [canvas, texture, theme]);

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  useFrame(({ camera }) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    // 1. Update countdown canvas strictly once per integer second (or on theme change)
    const remainingSec = Math.max(0, Math.floor((TARGET_NEW_YEAR_2027_MS - Date.now()) / 1000));
    if (
      remainingSec !== lastRenderedSecRef.current ||
      theme.id !== lastThemeIdRef.current
    ) {
      if (
        !celebratedZeroRef.current &&
        lastRenderedSecRef.current !== null &&
        lastRenderedSecRef.current > 0 &&
        remainingSec === 0
      ) {
        celebratedZeroRef.current = true;
        busRef.current.fireworkBurstNonce += 1;
        frozenAudioService.playUnleashChime();
      }

      const ctx = canvas.getContext('2d');
      if (ctx) {
        drawSkyTypographyCanvas(ctx, remainingSec, theme);
        texture.needsUpdate = true;
      }
      lastRenderedSecRef.current = remainingSec;
      lastThemeIdRef.current = theme.id;
    }

    // 2. Anchor inside the calm left mid-waist open night sky (below upper firework canopies,
    //    well clear to the left of the Christmas tree waist, non-rotating & always facing viewer):
    const persp = camera as THREE.PerspectiveCamera;
    const fovRad = THREE.MathUtils.degToRad(persp.fov || 45);
    const halfFrustumH = SKY_BACKDROP_DEPTH * Math.tan(fovRad * 0.5);
    const halfFrustumW = halfFrustumH * (persp.aspect || 1.6);

    // Refined, restrained scale (~24% of desktop viewport width)
    const planeWidth = THREE.MathUtils.clamp(
      halfFrustumW * 2.0 * 0.245,
      halfFrustumH * 0.64,
      halfFrustumH * 1.02
    );
    const planeHeight = planeWidth * (CANVAS_H / CANVAS_W);
    mesh.scale.set(planeWidth, planeHeight, 1);

    // Horizontal placement in left night-sky clearing, keeping generous breathing room before the tree waist
    const desiredLeftX = -halfFrustumW * 0.80;
    const maxCenterBeforeTreeWaist = -halfFrustumW * 0.27 - planeWidth * 0.5;
    const minCenterInsideScreen = -halfFrustumW * 0.93 + planeWidth * 0.5;
    const offsetX = THREE.MathUtils.clamp(
      desiredLeftX + planeWidth * 0.5,
      minCenterInsideScreen,
      Math.max(minCenterInsideScreen, maxCenterBeforeTreeWaist)
    );

    // Lowered vertical band at mid-waist sky clearing (ndc_y ~ +0.14), staying well below upper-left fireworks
    const offsetY = halfFrustumH * 0.14;

    _camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
    _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

    _planePos
      .copy(camera.position)
      .addScaledVector(_camFwd, SKY_BACKDROP_DEPTH)
      .addScaledVector(_camRight, offsetX)
      .addScaledVector(_camUp, offsetY);

    mesh.position.copy(_planePos);
    mesh.quaternion.copy(camera.quaternion);

    if (matRef.current) {
      matRef.current.opacity =
        0.78 + 0.18 * THREE.MathUtils.clamp(busRef.current.growthProgress * 1.6, 0, 1);
    }
  });

  return (
    <mesh ref={meshRef} renderOrder={-8} frustumCulled={false}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        ref={matRef}
        map={texture}
        transparent
        opacity={0.94}
        depthTest={true}
        depthWrite={false}
        fog={false}
        toneMapped={false}
      />
    </mesh>
  );
};
