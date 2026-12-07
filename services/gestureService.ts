import '@tensorflow/tfjs-backend-webgl';
import '@tensorflow/tfjs-converter';
import * as handpose from '@tensorflow-models/handpose';
import * as tf from '@tensorflow/tfjs-core';

export interface GestureDetectionResult {
  isOpen: boolean;
  isPinching: boolean;
  pinchStrength: number;
  isPointing: boolean;
  position: { x: number; y: number };
  aimPosition: { x: number; y: number };
  deltaX: number;
  velocityX: number;
  swipeDir: -1 | 0 | 1;
  opennessRatio: number;
}

const dist3D = (a: number[], b: number[]): number => {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = (a[2] || 0) - (b[2] || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

const clampUnit = (v: number): number => Math.max(-1, Math.min(1, v));

export class GestureService {
  private model: handpose.HandPose | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;

  // Smoothing & hysteresis state to prevent open/fist/pinch flickering
  private smoothedRatio = 1.5;
  private smoothedIndexRatio = 1.4;
  private smoothedMiddleRatio = 1.4;
  private smoothedOthersRatio = 1.4;
  private smoothedPinchRatio = 0.85;

  private smoothedX = 0;
  private smoothedY = 0;
  private smoothedAimX = 0;
  private smoothedAimY = 0;
  private smoothedVx = 0;

  private lastIsOpen = false;
  private lastIsPinching = false;
  private lastIsPointing = false;
  private pinchEnterStreak = 0;
  private pinchExitStreak = 0;
  private pointEnterStreak = 0;
  private pointExitStreak = 0;

  // Frame-to-frame motion & swipe state
  private hasPrevSample = false;
  private prevSampleTime = 0;
  private swipeCooldownUntil = 0;
  private initialized = false;

  async initialize(): Promise<void> {
    if (this.initialized && this.model) return;
    try {
      await tf.setBackend('webgl');
      await tf.ready();
    } catch {
      await tf.ready();
    }
    this.model = await handpose.load({
      detectionConfidence: 0.72,
      iouThreshold: 0.3,
      scoreThreshold: 0.72,
    });
    this.initialized = true;
  }

  private resetTrackingState(): void {
    this.smoothedRatio = 1.5;
    this.smoothedIndexRatio = 1.4;
    this.smoothedMiddleRatio = 1.4;
    this.smoothedOthersRatio = 1.4;
    this.smoothedPinchRatio = 0.85;
    this.smoothedX = 0;
    this.smoothedY = 0;
    this.smoothedAimX = 0;
    this.smoothedAimY = 0;
    this.smoothedVx = 0;
    this.lastIsOpen = false;
    this.lastIsPinching = false;
    this.lastIsPointing = false;
    this.pinchEnterStreak = 0;
    this.pinchExitStreak = 0;
    this.pointEnterStreak = 0;
    this.pointExitStreak = 0;
    this.hasPrevSample = false;
    this.prevSampleTime = 0;
    this.swipeCooldownUntil = 0;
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
        width: { ideal: 320 },
        height: { ideal: 240 },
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
    if (!this.model || !this.video || this.video.readyState < 2 || this.video.videoWidth === 0) {
      return null;
    }

    const predictions = await this.model.estimateHands(this.video);
    const now = performance.now();

    if (!predictions || predictions.length === 0) {
      // If hand leaves frame for > 280ms, reset motion & pinch anchors cleanly
      if (this.hasPrevSample && now - this.prevSampleTime > 280) {
        this.hasPrevSample = false;
        this.smoothedVx = 0;
        this.lastIsPinching = false;
        this.lastIsPointing = false;
        this.pinchEnterStreak = 0;
        this.pinchExitStreak = 0;
        this.pointEnterStreak = 0;
        this.pointExitStreak = 0;
      }
      return null;
    }

    const landmarks = predictions[0].landmarks;
    const wrist = landmarks[0];
    const thumbTip = landmarks[4];
    const indexMcp = landmarks[5];
    const indexPip = landmarks[6];
    const indexTip = landmarks[8];
    const middleMcp = landmarks[9];

    // Scale-invariant palm baseline (wrist to middle finger knuckle)
    const palmSize = Math.max(18, dist3D(wrist, middleMcp));

    // Finger extensions normalized by palm size
    const indexExt = dist3D(indexTip, wrist) / palmSize;
    const indexPipExt = dist3D(indexPip, wrist) / palmSize;
    const middleExt = dist3D(landmarks[12], wrist) / palmSize;
    const ringExt = dist3D(landmarks[16], wrist) / palmSize;
    const pinkyExt = dist3D(landmarks[20], wrist) / palmSize;
    const indexStraight = dist3D(indexTip, indexMcp) / palmSize;

    // Thumb-to-index tip normalized pinch distance
    const rawPinchRatio = dist3D(thumbTip, indexTip) / palmSize;
    const thumbToIndexKnuckle = dist3D(thumbTip, indexMcp) / palmSize;

    const rawRatio = (indexExt + middleExt + ringExt + pinkyExt) / 4;
    const rawOthers = (middleExt + ringExt + pinkyExt) / 3;

    // Exponential smoothing for silky, jitter-free gesture classification
    this.smoothedRatio = this.smoothedRatio * 0.6 + rawRatio * 0.4;
    this.smoothedIndexRatio = this.smoothedIndexRatio * 0.55 + indexExt * 0.45;
    this.smoothedMiddleRatio = this.smoothedMiddleRatio * 0.55 + middleExt * 0.45;
    this.smoothedOthersRatio = this.smoothedOthersRatio * 0.55 + rawOthers * 0.45;
    this.smoothedPinchRatio = this.smoothedPinchRatio * 0.46 + rawPinchRatio * 0.54;

    // Guard against mistaking a tight closed fist for a thumb-index pinch:
    // In a closed fist, all 4 fingers curl into the palm simultaneously and index PIP drops low.
    const isClosedFistPosture =
      this.smoothedIndexRatio < 1.18 &&
      this.smoothedOthersRatio < 1.18 &&
      indexPipExt < 1.14;

    // 1. Thumb-Index Pinch Detection (Highest Priority — Video 2 Pinch-to-Grab Photo)
    if (!this.lastIsPinching) {
      const tipsMeeting =
        this.smoothedPinchRatio < 0.39 &&
        !isClosedFistPosture &&
        (this.smoothedOthersRatio > 1.2 || rawPinchRatio < thumbToIndexKnuckle * 0.88);

      if (tipsMeeting) {
        this.pinchEnterStreak += 1;
        // Immediate lock on decisive pinch (< 0.30) or 2 consecutive frames
        if (this.smoothedPinchRatio < 0.3 || this.pinchEnterStreak >= 2) {
          this.lastIsPinching = true;
          this.pinchExitStreak = 0;
        }
      } else {
        this.pinchEnterStreak = 0;
      }
    } else {
      const releasedPinch =
        this.smoothedPinchRatio > 0.53 ||
        (this.smoothedIndexRatio < 1.06 && this.smoothedOthersRatio < 1.06);

      if (releasedPinch) {
        this.pinchExitStreak += 1;
        // 3-frame grace (~120ms) keeps photo locked during subtle hand movements/flicks
        if (this.pinchExitStreak >= 3) {
          this.lastIsPinching = false;
          this.pinchEnterStreak = 0;
        }
      } else {
        this.pinchExitStreak = 0;
      }
    }

    const pinchStrength = Math.max(
      0,
      Math.min(1, (0.72 - this.smoothedPinchRatio) / (0.72 - 0.28))
    );

    // 2. Single-Index Pointing Detection (secondary fallback when not pinching)
    if (this.lastIsPinching) {
      this.lastIsPointing = false;
      this.pointEnterStreak = 0;
    } else if (!this.lastIsPointing) {
      const qualifies =
        this.smoothedIndexRatio > 1.65 &&
        indexStraight > 0.7 &&
        this.smoothedOthersRatio < 1.36 &&
        this.smoothedIndexRatio - this.smoothedMiddleRatio > 0.3 &&
        this.smoothedPinchRatio > 0.48;
      if (qualifies) {
        this.pointEnterStreak += 1;
        if (this.pointEnterStreak >= 3) {
          this.lastIsPointing = true;
          this.pointExitStreak = 0;
        }
      } else {
        this.pointEnterStreak = 0;
      }
    } else {
      const shouldExit =
        this.smoothedIndexRatio < 1.44 ||
        this.smoothedOthersRatio > 1.54 ||
        this.smoothedIndexRatio - this.smoothedMiddleRatio < 0.15;
      if (shouldExit) {
        this.pointExitStreak += 1;
        if (this.pointExitStreak >= 3) {
          this.lastIsPointing = false;
          this.pointEnterStreak = 0;
        }
      } else {
        this.pointExitStreak = 0;
      }
    }

    // 3. Open Palm (Unleash Nebula) vs Closed Fist (Reform Tree)
    // Frozen whenever pinching so pinching a photo in the nebula NEVER collapses the nebula!
    if (!this.lastIsPinching && !this.lastIsPointing) {
      if (!this.lastIsOpen && this.smoothedRatio > 1.66 && this.smoothedOthersRatio > 1.54) {
        this.lastIsOpen = true;
      } else if (this.lastIsOpen && this.smoothedRatio < 1.34 && this.smoothedOthersRatio < 1.3) {
        this.lastIsOpen = false;
      }
    }

    // 4. Spatial Coordinates (Mirrored Screen NDC -1..1)
    const width = this.video.videoWidth || 320;
    const height = this.video.videoHeight || 240;

    // Palm center for smooth 3D rotation & camera elevation parallax
    const rawPalmX = -1 * ((middleMcp[0] / width) * 2 - 1);
    const rawPalmY = -1 * ((middleMcp[1] / height) * 2 - 1);

    // Thumb-index pinch midpoint for precise screen-space photo aiming (amplified 1.24x for effortless full-screen reach)
    const pinchMidX = thumbTip[0] * 0.45 + indexTip[0] * 0.55;
    const pinchMidY = thumbTip[1] * 0.45 + indexTip[1] * 0.55;
    const rawAimX = clampUnit(-1 * ((pinchMidX / width) * 2 - 1) * 1.24);
    const rawAimY = clampUnit(-1 * ((pinchMidY / height) * 2 - 1) * 1.24);

    const prevX = this.smoothedX;
    if (!this.hasPrevSample || now - this.prevSampleTime > 320) {
      this.smoothedX = rawPalmX;
      this.smoothedY = rawPalmY;
      this.smoothedAimX = rawAimX;
      this.smoothedAimY = rawAimY;
      this.smoothedVx = 0;
      this.hasPrevSample = true;
      this.prevSampleTime = now;

      return {
        isOpen: this.lastIsOpen,
        isPinching: this.lastIsPinching,
        pinchStrength,
        isPointing: this.lastIsPointing,
        position: {
          x: clampUnit(this.smoothedX),
          y: clampUnit(this.smoothedY),
        },
        aimPosition: {
          x: clampUnit(this.smoothedAimX),
          y: clampUnit(this.smoothedAimY),
        },
        deltaX: 0,
        velocityX: 0,
        swipeDir: 0,
        opennessRatio: this.smoothedRatio,
      };
    }

    this.smoothedX = this.smoothedX * 0.52 + rawPalmX * 0.48;
    this.smoothedY = this.smoothedY * 0.68 + rawPalmY * 0.32;
    // Extra-smooth aiming cursor filter (eliminates webcam landmark micro-tremor while staying responsive)
    this.smoothedAimX = this.smoothedAimX * 0.58 + rawAimX * 0.42;
    this.smoothedAimY = this.smoothedAimY * 0.58 + rawAimY * 0.42;

    const dt = Math.max(0.016, Math.min(0.16, (now - this.prevSampleTime) / 1000));
    this.prevSampleTime = now;

    const rawDeltaX = this.smoothedX - prevX;
    const deltaX = Math.abs(rawDeltaX) > 0.0035 ? rawDeltaX : 0;
    const instVx = rawDeltaX / dt;
    this.smoothedVx = this.smoothedVx * 0.52 + instVx * 0.48;

    // 5. Discrete Left/Right Flick Gesture (cycles zoomed photo when briskly flicked)
    let swipeDir: -1 | 0 | 1 = 0;
    if (
      now > this.swipeCooldownUntil &&
      Math.abs(this.smoothedVx) > 1.3 &&
      Math.abs(rawDeltaX) > 0.024
    ) {
      swipeDir = this.smoothedVx > 0 ? 1 : -1;
      this.swipeCooldownUntil = now + 580;
    }

    return {
      isOpen: this.lastIsOpen,
      isPinching: this.lastIsPinching,
      pinchStrength,
      isPointing: this.lastIsPointing,
      position: {
        x: clampUnit(this.smoothedX),
        y: clampUnit(this.smoothedY),
      },
      aimPosition: {
        x: clampUnit(this.smoothedAimX),
        y: clampUnit(this.smoothedAimY),
      },
      deltaX,
      velocityX: this.smoothedVx,
      swipeDir,
      opennessRatio: this.smoothedRatio,
    };
  }
}

export const gestureService = new GestureService();