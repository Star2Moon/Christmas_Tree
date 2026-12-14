import '@tensorflow/tfjs-backend-webgl';
import '@tensorflow/tfjs-converter';
import * as tf from '@tensorflow/tfjs-core';
import { load as loadTfjsHandDetector } from '@tensorflow-models/hand-pose-detection/dist/tfjs/detector';
import type { HandDetector } from '@tensorflow-models/hand-pose-detection/dist/hand_detector';
import type { Hand, Keypoint } from '@tensorflow-models/hand-pose-detection/dist/types';

export interface GestureDetectionResult {
  handCount: number;
  isOpen: boolean;
  isDualIndexTouching: boolean;
  opennessRatio: number;
}

interface SingleHandMetrics {
  palmSize2D: number;
  wrist2D: Keypoint;
  middleMcp2D: Keypoint;
  indexMcp2D: Keypoint;
  indexPip2D: Keypoint;
  indexTip2D: Keypoint;
  indexRatio: number;
  othersRatio: number;
  allRatio: number;
  indexStraight: number;
  isOpenPalm: boolean;
  isClosedFist: boolean;
  isIndexExtendedForTouch: boolean;
}

const dist2D = (a: Keypoint, b: Keypoint): number => Math.hypot(a.x - b.x, a.y - b.y);

const dist3D = (a: Keypoint, b: Keypoint): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

const analyzeSingleHand = (hand: Hand): SingleHandMetrics | null => {
  const kp2 = hand.keypoints;
  if (!kp2 || kp2.length < 21) return null;

  const wrist2D = kp2[0];
  const indexMcp2D = kp2[5];
  const indexPip2D = kp2[6];
  const indexTip2D = kp2[8];
  const middleMcp2D = kp2[9];
  const middleTip2D = kp2[12];
  const ringTip2D = kp2[16];
  const pinkyTip2D = kp2[20];

  const palmSize2D = Math.max(14, dist2D(wrist2D, middleMcp2D));

  const indexExt2D = dist2D(indexTip2D, wrist2D) / palmSize2D;
  const indexPipExt2D = dist2D(indexPip2D, wrist2D) / palmSize2D;
  const middleExt2D = dist2D(middleTip2D, wrist2D) / palmSize2D;
  const ringExt2D = dist2D(ringTip2D, wrist2D) / palmSize2D;
  const pinkyExt2D = dist2D(pinkyTip2D, wrist2D) / palmSize2D;
  const indexStraight2D = dist2D(indexTip2D, indexMcp2D) / palmSize2D;

  // Combine 2D shared-plane ratios with view-angle-invariant 3D intra-hand ratios when available
  let indexRatio = indexExt2D;
  let middleRatio = middleExt2D;
  let ringRatio = ringExt2D;
  let pinkyRatio = pinkyExt2D;
  let indexStraight = indexStraight2D;

  const kp3 = hand.keypoints3D;
  if (kp3 && kp3.length >= 21) {
    const palm3D = dist3D(kp3[0], kp3[9]);
    if (palm3D > 0.015) {
      const idx3 = dist3D(kp3[8], kp3[0]) / palm3D;
      const mid3 = dist3D(kp3[12], kp3[0]) / palm3D;
      const rng3 = dist3D(kp3[16], kp3[0]) / palm3D;
      const pnk3 = dist3D(kp3[20], kp3[0]) / palm3D;
      const str3 = dist3D(kp3[8], kp3[5]) / palm3D;

      indexRatio = Math.max(indexExt2D, idx3 * 0.96);
      middleRatio = Math.max(middleExt2D, mid3 * 0.96);
      ringRatio = Math.max(ringExt2D, rng3 * 0.96);
      pinkyRatio = Math.max(pinkyExt2D, pnk3 * 0.96);
      indexStraight = Math.max(indexStraight2D, str3 * 0.96);
    }
  }

  const othersRatio = (middleRatio + ringRatio + pinkyRatio) / 3;
  const allRatio = (indexRatio + middleRatio + ringRatio + pinkyRatio) / 4;

  // 1. Open Palm (手张掌): five fingers spread comfortably open
  const isOpenPalm = allRatio > 1.58 && othersRatio > 1.48 && indexRatio > 1.52;

  // 2. Closed Fist (手握拳): all 4 fingers (including index finger!) curled into palm
  const isClosedFist =
    indexRatio < 1.35 &&
    othersRatio < 1.33 &&
    allRatio < 1.34 &&
    indexStraight < 0.62;

  // 3. Index Extended Outward (candidate for Dual-Hand Index Fingertip Touch)
  const isIndexExtendedForTouch =
    !isClosedFist &&
    indexRatio > 1.36 &&
    indexStraight > 0.55 &&
    indexExt2D > indexPipExt2D * 1.04;

  return {
    palmSize2D,
    wrist2D,
    middleMcp2D,
    indexMcp2D,
    indexPip2D,
    indexTip2D,
    indexRatio,
    othersRatio,
    allRatio,
    indexStraight,
    isOpenPalm,
    isClosedFist,
    isIndexExtendedForTouch,
  };
};

/**
 * Evaluates whether two detected hands are touching their index fingertips head-to-head (👉👈).
 */
const checkDualIndexTouch = (
  a: SingleHandMetrics,
  b: SingleHandMetrics,
  currentlyTouching: boolean
): boolean => {
  if (!a.isIndexExtendedForTouch || !b.isIndexExtendedForTouch) {
    return false;
  }

  const avgPalm = (a.palmSize2D + b.palmSize2D) * 0.5;
  const palmDist = dist2D(a.middleMcp2D, b.middleMcp2D);
  // Ensure two distinct hands rather than overlapping duplicate boxes on the same hand
  if (palmDist < avgPalm * 0.9) {
    return false;
  }

  const tipDist = dist2D(a.indexTip2D, b.indexTip2D);
  const mcpDist = dist2D(a.indexMcp2D, b.indexMcp2D);
  const tipDistRatio = tipDist / avgPalm;

  // Fingertips must converge closer together than their base knuckles
  if (tipDist >= mcpDist * 0.82) {
    return false;
  }

  // Head-to-head opposition check: the two index fingers should point generally toward each other,
  // not parallel side-by-side in the exact same direction.
  const vecAx = a.indexTip2D.x - a.indexMcp2D.x;
  const vecAy = a.indexTip2D.y - a.indexMcp2D.y;
  const vecBx = b.indexTip2D.x - b.indexMcp2D.x;
  const vecBy = b.indexTip2D.y - b.indexMcp2D.y;
  const lenA = Math.max(1e-4, Math.hypot(vecAx, vecAy));
  const lenB = Math.max(1e-4, Math.hypot(vecBx, vecBy));
  const cosAngle = (vecAx * vecBx + vecAy * vecBy) / (lenA * lenB);

  const maxCos = currentlyTouching ? 0.55 : 0.38;
  if (cosAngle > maxCos) {
    return false;
  }

  // Hysteresis distance threshold (tighter to enter, generous to hold steady without flicker)
  const maxTipRatio = currentlyTouching ? 1.04 : 0.72;
  return tipDistRatio <= maxTipRatio;
};

export class GestureService {
  private detector: HandDetector | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private initialized = false;

  private smoothedRatio = 1.5;
  private lastIsOpen = false;
  private lastIsDualTouching = false;

  private openEnterStreak = 0;
  private fistEnterStreak = 0;
  private dualEnterStreak = 0;

  private lastSeenHandAt = 0;
  private dualHoldGraceUntil = 0;

  async initialize(): Promise<void> {
    if (this.initialized && this.detector) return;
    try {
      await tf.setBackend('webgl');
      await tf.ready();
    } catch {
      await tf.ready();
    }

    try {
      this.detector = await loadTfjsHandDetector({
        runtime: 'tfjs',
        modelType: 'full',
        maxHands: 2,
      });
    } catch {
      this.detector = await loadTfjsHandDetector({
        runtime: 'tfjs',
        modelType: 'lite',
        maxHands: 2,
      });
    }
    this.initialized = true;
  }

  private resetTrackingState(): void {
    this.smoothedRatio = 1.5;
    this.lastIsOpen = false;
    this.lastIsDualTouching = false;
    this.openEnterStreak = 0;
    this.fistEnterStreak = 0;
    this.dualEnterStreak = 0;
    this.lastSeenHandAt = 0;
    this.dualHoldGraceUntil = 0;
  }

  async setupCamera(videoElement: HTMLVideoElement): Promise<void> {
    this.stopCamera();
    this.video = videoElement;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头访问');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 480 },
        height: { ideal: 360 },
      },
    });

    this.stream = stream;
    this.video.srcObject = stream;

    await new Promise<void>((resolve, reject) => {
      if (!this.video) return reject(new Error('视频元素未就绪'));
      this.video.onloadedmetadata = () => {
        this.video
          ?.play()
          .then(() => resolve())
          .catch((err) => reject(err));
      };
      this.video.onerror = () => reject(new Error('摄像头视频流初始化失败'));
    });

    this.resetTrackingState();
  }

  stopCamera(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.resetTrackingState();
  }

  async detect(): Promise<GestureDetectionResult | null> {
    if (
      !this.detector ||
      !this.video ||
      this.video.readyState < 2 ||
      this.video.videoWidth === 0
    ) {
      return null;
    }

    const now = performance.now();
    const hands = await this.detector.estimateHands(this.video, {
      flipHorizontal: false,
      staticImageMode: false,
    });

    const validMetrics: SingleHandMetrics[] = [];
    if (hands && hands.length > 0) {
      for (let i = 0; i < hands.length; i++) {
        if ((hands[i].score ?? 1) < 0.55) continue;
        const m = analyzeSingleHand(hands[i]);
        if (m) validMetrics.push(m);
      }
    }

    if (validMetrics.length === 0) {
      // Bridge transient 1-3 frame webcam inference dropouts (< 360ms) smoothly
      if (this.lastSeenHandAt > 0 && now - this.lastSeenHandAt <= 360) {
        return {
          handCount: 1,
          isOpen: this.lastIsOpen,
          isDualIndexTouching: this.lastIsDualTouching,
          opennessRatio: this.smoothedRatio,
        };
      }
      this.lastIsDualTouching = false;
      this.openEnterStreak = 0;
      this.fistEnterStreak = 0;
      this.dualEnterStreak = 0;
      this.dualHoldGraceUntil = 0;
      return null;
    }

    this.lastSeenHandAt = now;

    const maxAllRatio = Math.max(...validMetrics.map((m) => m.allRatio));
    this.smoothedRatio = this.smoothedRatio * 0.58 + maxAllRatio * 0.42;

    // Evaluate the 3 canonical gestures:
    // A. Dual-Hand Index Fingertip Touch (两个手的食指头与头连在一起)
    const rawDualTouch =
      validMetrics.length >= 2 &&
      checkDualIndexTouch(validMetrics[0], validMetrics[1], this.lastIsDualTouching);

    // B. Closed Fist (手握拳): every detected hand is curled into a fist
    const allHandsClosedFist = validMetrics.every((m) => m.isClosedFist);

    // C. Open Palm (手张掌): at least one hand is spread open (and not doing dual-index touch)
    const anyHandOpenPalm = !rawDualTouch && validMetrics.some((m) => m.isOpenPalm);

    // Priority 1: Closed Fist IMMEDIATELY cancels photo showcase and reforms the Christmas tree
    if (allHandsClosedFist) {
      this.fistEnterStreak += 1;
      this.openEnterStreak = 0;
      this.dualEnterStreak = 0;
      if (this.fistEnterStreak >= 2 || !this.lastIsOpen) {
        this.lastIsOpen = false;
        this.lastIsDualTouching = false;
        this.dualHoldGraceUntil = 0;
      }
    } else {
      this.fistEnterStreak = 0;
    }

    // Priority 2: Dual-Hand Index Fingertip Touch (active in scattered state)
    if (!allHandsClosedFist && rawDualTouch) {
      this.dualEnterStreak += 1;
      this.openEnterStreak = 0;
      this.dualHoldGraceUntil = now + 440;
      if (this.dualEnterStreak >= 2) {
        this.lastIsDualTouching = true;
      }
    } else {
      this.dualEnterStreak = 0;
      if (this.lastIsDualTouching) {
        // Exit immediately if user spreads an Open Palm or clenches a Fist;
        // otherwise allow a 440ms micro-jitter grace window before releasing
        if (anyHandOpenPalm || allHandsClosedFist || now > this.dualHoldGraceUntil) {
          this.lastIsDualTouching = false;
          this.dualHoldGraceUntil = 0;
        }
      }
    }

    // Priority 3: Open Palm scatters the tree (and stops photo showcase if previously running)
    if (!allHandsClosedFist && !this.lastIsDualTouching && anyHandOpenPalm) {
      this.openEnterStreak += 1;
      if (this.openEnterStreak >= 2) {
        this.lastIsOpen = true;
      }
    } else if (!anyHandOpenPalm) {
      this.openEnterStreak = 0;
    }

    return {
      handCount: validMetrics.length,
      isOpen: this.lastIsOpen,
      isDualIndexTouching: this.lastIsDualTouching,
      opennessRatio: this.smoothedRatio,
    };
  }
}

export const gestureService = new GestureService();