import '@tensorflow/tfjs-backend-webgl';
import '@tensorflow/tfjs-converter';
import * as handpose from '@tensorflow-models/handpose';
import * as tf from '@tensorflow/tfjs-core';

export interface GestureDetectionResult {
  isOpen: boolean;
  isPointing: boolean;
  position: { x: number; y: number };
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

export class GestureService {
  private model: handpose.HandPose | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;

  // Smoothing & hysteresis state to prevent open/fist/pointing flickering
  private smoothedRatio = 1.5;
  private smoothedIndexRatio = 1.4;
  private smoothedMiddleRatio = 1.4;
  private smoothedOthersRatio = 1.4;
  private smoothedX = 0;
  private smoothedY = 0;
  private smoothedVx = 0;

  private lastIsOpen = false;
  private lastIsPointing = false;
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
    this.smoothedX = 0;
    this.smoothedY = 0;
    this.smoothedVx = 0;
    this.lastIsOpen = false;
    this.lastIsPointing = false;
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
      // If hand leaves frame for > 260ms, reset motion anchor so re-entry never causes a spin jump
      if (this.hasPrevSample && now - this.prevSampleTime > 260) {
        this.hasPrevSample = false;
        this.smoothedVx = 0;
        this.lastIsPointing = false;
        this.pointEnterStreak = 0;
        this.pointExitStreak = 0;
      }
      return null;
    }

    const landmarks = predictions[0].landmarks;
    const wrist = landmarks[0];
    const indexMcp = landmarks[5];
    const middleMcp = landmarks[9];

    // Scale-invariant palm baseline (wrist to middle finger knuckle)
    const palmSize = Math.max(18, dist3D(wrist, middleMcp));

    // Individual finger extensions relative to palm size
    const indexExt = dist3D(landmarks[8], wrist) / palmSize;
    const middleExt = dist3D(landmarks[12], wrist) / palmSize;
    const ringExt = dist3D(landmarks[16], wrist) / palmSize;
    const pinkyExt = dist3D(landmarks[20], wrist) / palmSize;
    const indexStraight = dist3D(landmarks[8], indexMcp) / palmSize;

    const rawRatio = (indexExt + middleExt + ringExt + pinkyExt) / 4;
    const rawOthers = (middleExt + ringExt + pinkyExt) / 3;

    // Exponential smoothing for silky, jitter-free gesture classification
    this.smoothedRatio = this.smoothedRatio * 0.62 + rawRatio * 0.38;
    this.smoothedIndexRatio = this.smoothedIndexRatio * 0.55 + indexExt * 0.45;
    this.smoothedMiddleRatio = this.smoothedMiddleRatio * 0.55 + middleExt * 0.45;
    this.smoothedOthersRatio = this.smoothedOthersRatio * 0.55 + rawOthers * 0.45;

    // 1. Single-Index Pointing Detection (Index straight & extended, middle/ring/pinky curled)
    // Hysteresis + streak guard prevents flickering and protects zoomed photo during left/right flicks
    if (!this.lastIsPointing) {
      const qualifies =
        this.smoothedIndexRatio > 1.62 &&
        indexStraight > 0.68 &&
        this.smoothedOthersRatio < 1.4 &&
        this.smoothedIndexRatio - this.smoothedMiddleRatio > 0.28;
      if (qualifies) {
        this.pointEnterStreak += 1;
        if (this.pointEnterStreak >= 2) {
          this.lastIsPointing = true;
          this.pointExitStreak = 0;
        }
      } else {
        this.pointEnterStreak = 0;
      }
    } else {
      const shouldExit =
        this.smoothedIndexRatio < 1.42 ||
        this.smoothedOthersRatio > 1.56 ||
        this.smoothedIndexRatio - this.smoothedMiddleRatio < 0.14;
      if (shouldExit) {
        this.pointExitStreak += 1;
        // ~4 frames grace (~180ms) keeps photo zoom steady while swiping finger left/right
        if (this.pointExitStreak >= 4) {
          this.lastIsPointing = false;
          this.pointEnterStreak = 0;
        }
      } else {
        this.pointExitStreak = 0;
      }
    }

    // 2. Open Palm vs Closed Fist (frozen while single-index pointing so zooming never morphs the tree)
    if (!this.lastIsPointing) {
      if (!this.lastIsOpen && this.smoothedRatio > 1.72) {
        this.lastIsOpen = true;
      } else if (this.lastIsOpen && this.smoothedRatio < 1.42) {
        this.lastIsOpen = false;
      }
    }

    // 3. Normalized mirrored anchor (-1..1):
    // Track index fingertip slightly weighted when pointing for snappy flick-to-switch, palm center otherwise
    const width = this.video.videoWidth || 320;
    const height = this.video.videoHeight || 240;
    const anchorX = this.lastIsPointing
      ? middleMcp[0] * 0.55 + landmarks[8][0] * 0.45
      : middleMcp[0];
    const anchorY = middleMcp[1];

    const rawX = -1 * ((anchorX / width) * 2 - 1);
    const rawY = -1 * ((anchorY / height) * 2 - 1);

    const prevX = this.smoothedX;
    if (!this.hasPrevSample || now - this.prevSampleTime > 320) {
      // Fresh hand entry: snap cleanly with zero velocity spike
      this.smoothedX = rawX;
      this.smoothedY = rawY;
      this.smoothedVx = 0;
      this.hasPrevSample = true;
      this.prevSampleTime = now;

      return {
        isOpen: this.lastIsOpen,
        isPointing: this.lastIsPointing,
        position: {
          x: Math.max(-1, Math.min(1, this.smoothedX)),
          y: Math.max(-1, Math.min(1, this.smoothedY)),
        },
        deltaX: 0,
        velocityX: 0,
        swipeDir: 0,
        opennessRatio: this.smoothedRatio,
      };
    }

    // Snappy horizontal smoothing so direct-follow tree rotation feels immediate & responsive
    this.smoothedX = this.smoothedX * 0.52 + rawX * 0.48;
    this.smoothedY = this.smoothedY * 0.68 + rawY * 0.32;

    const dt = Math.max(0.016, Math.min(0.16, (now - this.prevSampleTime) / 1000));
    this.prevSampleTime = now;

    const rawDeltaX = this.smoothedX - prevX;
    const deltaX = Math.abs(rawDeltaX) > 0.0035 ? rawDeltaX : 0;
    const instVx = rawDeltaX / dt;
    this.smoothedVx = this.smoothedVx * 0.52 + instVx * 0.48;

    // 4. Discrete Left/Right Flick Gesture (used during 3D photo zoom to switch prev/next photo)
    let swipeDir: -1 | 0 | 1 = 0;
    if (
      now > this.swipeCooldownUntil &&
      Math.abs(this.smoothedVx) > 1.25 &&
      Math.abs(rawDeltaX) > 0.022
    ) {
      swipeDir = this.smoothedVx > 0 ? 1 : -1;
      this.swipeCooldownUntil = now + 600;
    }

    return {
      isOpen: this.lastIsOpen,
      isPointing: this.lastIsPointing,
      position: {
        x: Math.max(-1, Math.min(1, this.smoothedX)),
        y: Math.max(-1, Math.min(1, this.smoothedY)),
      },
      deltaX,
      velocityX: this.smoothedVx,
      swipeDir,
      opennessRatio: this.smoothedRatio,
    };
  }
}

export const gestureService = new GestureService();