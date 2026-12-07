import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { Upload } from 'lucide-react';

import { SceneStage } from './components/SceneStage';
import { ControlDock } from './components/ControlDock';
import { PhotoLightbox } from './components/PhotoLightbox';
import { GestureAimCursor } from './components/GestureAimCursor';
import { gestureService } from './services/gestureService';
import { frozenAudioService } from './services/audioService';
import {
  buildPhotoItemsFromBundledUrls,
  buildPhotoItemsFromFiles,
  extractDroppedAssets,
  getDefaultFrozenPhotos,
  revokePhotoItems,
} from './services/photoLoaderService';
import bundledGiftAssets from 'virtual:bundled-gift-assets';
import { detectSoftwareWebGL } from './utils/geometry';
import { THEMES } from './utils/themes';
import { AnimationBus, HandGestureState, PhotoItem, ThemeId } from './types';

export default function App() {
  const isSoftwareGl = useMemo(() => detectSoftwareWebGL(), []);

  // Theme State (Defaults to Obsidian Rose & Champagne Dust)
  const [themeId, setThemeId] = useState<ThemeId>('romance');
  const theme = THEMES[themeId];

  const isGiftMode = bundledGiftAssets.isGiftMode;

  // Photos State (automatically loads bundled public/photos/ when present)
  const [photos, setPhotos] = useState<PhotoItem[]>(() =>
    bundledGiftAssets.photos.length > 0
      ? buildPhotoItemsFromBundledUrls(bundledGiftAssets.photos)
      : getDefaultFrozenPhotos()
  );
  const [isUsingUserFolder, setIsUsingUserFolder] = useState(
    () => bundledGiftAssets.photos.length > 0
  );

  // Audio State (automatically preloads bundled public/music/ track when present)
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [hasCustomAudio, setHasCustomAudio] = useState(() => Boolean(bundledGiftAssets.musicUrl));
  const audioAutoUnlockedRef = useRef(false);

  // Interactive UI State
  const [isExploded, setIsExploded] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [activePhotoIndex, setActivePhotoIndex] = useState<number | null>(null);
  const [isDraggingAsset, setIsDraggingAsset] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [webglLost, setWebglLost] = useState(false);

  // Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const detectRafRef = useRef<number | null>(null);
  const lastHandOpenRef = useRef<boolean>(false);
  const noticeTimerRef = useRef<number | null>(null);
  const cameraSessionRef = useRef(0);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [gestureUi, setGestureUi] = useState<HandGestureState>({
    detected: false,
    isOpen: false,
    isPinching: false,
    isPointing: false,
    swipeVelocityX: 0,
    focusedPhotoIndex: null,
    hoveredPhotoIndex: null,
    handPosition: { x: 0, y: 0 },
    aimPosition: { x: 0, y: 0 },
  });

  // Shared 60fps animation & audio reactivity bus (mutated in-place, zero React re-renders)
  const busRef = useRef<AnimationBus>({
    growthProgress: 0,
    introReplayNonce: 0,
    progress: 1,
    targetProgress: 1,
    manualExploded: false,
    pointerHoldExplode: false,
    handDetected: false,
    handOpen: false,
    handPinching: false,
    handPinchStrength: 0,
    handPointing: false,
    handPosition: { x: 0, y: 0 },
    handAimPos: { x: 0, y: 0 },
    handPendingDeltaX: 0,
    handVelocityX: 0,
    handSwipeDir: 0,
    gestureHoveredIndex: null,
    gestureFocusedIndex: null,
    lightboxOpen: false,
    autoRotate: true,
    userOrbiting: false,
    hoveredPhotoId: null,
    audioPlaying: false,
    audioEnergy: 0,
    audioBass: 0,
    audioMid: 0,
    audioHigh: 0,
    audioBassOnset: 0,
    audioMidOnset: 0,
    audioHighOnset: 0,
    audioChorus: 0,
    fireworkBurstNonce: 0,
  });

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
    }, 4400);
  }, []);

  useEffect(() => {
    busRef.current.manualExploded = isExploded;
  }, [isExploded]);

  useEffect(() => {
    busRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    const isOpen = activePhotoIndex !== null;
    busRef.current.lightboxOpen = isOpen;
    if (isOpen) {
      busRef.current.gestureHoveredIndex = null;
      busRef.current.gestureFocusedIndex = null;
    }
  }, [activePhotoIndex]);

  // Preload bundled gift music & auto-start smoothly on the viewer's first touch/click
  useEffect(() => {
    if (!bundledGiftAssets.musicUrl) return;
    frozenAudioService.prepareBundledAudio(
      bundledGiftAssets.musicUrl,
      bundledGiftAssets.musicName || '新年专属配乐'
    );

    const unlockBundledAudio = (ev: Event) => {
      if (audioAutoUnlockedRef.current) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-audio-toggle="true"]')) {
        audioAutoUnlockedRef.current = true;
        return;
      }
      audioAutoUnlockedRef.current = true;
      frozenAudioService.setEnabled(true);
      setAudioEnabled(true);
    };

    window.addEventListener('pointerdown', unlockBundledAudio, { once: true, capture: true });
    window.addEventListener('keydown', unlockBundledAudio, { once: true, capture: true });

    return () => {
      window.removeEventListener('pointerdown', unlockBundledAudio, { capture: true });
      window.removeEventListener('keydown', unlockBundledAudio, { capture: true });
    };
  }, []);

  useEffect(() => {
    return () => {
      if (detectRafRef.current !== null) {
        cancelAnimationFrame(detectRafRef.current);
      }
      gestureService.stopCamera();
      frozenAudioService.dispose();
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const applyUserFiles = useCallback(
    (files: File[], customFolderName?: string) => {
      const nextItems = buildPhotoItemsFromFiles(files, customFolderName);
      if (nextItems.length === 0) {
        showNotice('未在所选内容中找到图片文件，请选择包含 JPG / PNG / WebP 的照片文件夹');
        return;
      }

      setPhotos((prev) => {
        revokePhotoItems(prev);
        return nextItems;
      });
      setIsUsingUserFolder(true);
      const label = customFolderName || nextItems[0].subtitle || '我的照片文件夹';
      setActivePhotoIndex(null);

      const shownCount = Math.min(nextItems.length, 120);
      if (nextItems.length > 120) {
        showNotice(`已导入 ${nextItems.length} 张照片，树身悬挂前 ${shownCount} 张原图拍立得，相册可浏览全部`);
      } else {
        showNotice(`已从「${label}」导入全部 ${nextItems.length} 张原图拍立得挂满主树`);
      }
      frozenAudioService.playReformChime();
    },
    [showNotice]
  );

  const applyUserAudioFile = useCallback(
    async (file: File) => {
      try {
        const title = await frozenAudioService.loadLocalAudioFile(file);
        setAudioEnabled(true);
        setHasCustomAudio(true);
        showNotice(`正在播放《${title}》· 星河与烟花已进入实时声光律动`);
      } catch {
        showNotice('音频文件加载失败，请确认格式为 MP3 / FLAC / WAV / M4A');
      }
    },
    [showNotice]
  );

  const handleFolderInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    const derivedName = firstRel && firstRel.includes('/') ? firstRel.split('/')[0] : undefined;
    applyUserFiles(files, derivedName);
    e.target.value = '';
  };

  const handleFilesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    applyUserFiles(Array.from(fileList), '精选照片');
    e.target.value = '';
  };

  const handleAudioInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      applyUserAudioFile(file);
    }
    e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (isGiftMode) return;
    e.preventDefault();
    if (!isDraggingAsset) setIsDraggingAsset(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (isGiftMode) return;
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingAsset(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    if (isGiftMode) return;
    e.preventDefault();
    setIsDraggingAsset(false);
    const { images, audioFile } = await extractDroppedAssets(e.dataTransfer);

    if (images.length > 0) {
      applyUserFiles(images, '拖入的照片文件夹');
    }
    if (audioFile) {
      await applyUserAudioFile(audioFile);
    }
    if (images.length === 0 && !audioFile) {
      showNotice('请拖入照片文件夹、图片文件或本地音频文件');
    }
  };

  const handleTriggerFireworks = useCallback(() => {
    busRef.current.fireworkBurstNonce += 1;
    frozenAudioService.playPhotoFocusChime();
  }, []);

  const handleReplayIntro = useCallback(() => {
    setIsExploded(false);
    busRef.current.manualExploded = false;
    busRef.current.introReplayNonce += 1;
    frozenAudioService.playReformChime();
  }, []);

  const handleToggleExplode = useCallback(() => {
    setIsExploded((prev) => {
      const next = !prev;
      if (next) {
        busRef.current.fireworkBurstNonce += 1;
        frozenAudioService.playUnleashChime();
      } else {
        frozenAudioService.playReformChime();
      }
      return next;
    });
  }, []);

  // Keyboard shortcuts: H = Hide/Show HUD, Space = Toggle Explode, F = Launch Fireworks, R = Replay Opening Growth
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activePhotoIndex !== null) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        handleTriggerFireworks();
      } else if (e.key === 'r' || e.key === 'R') {
        handleReplayIntro();
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleToggleExplode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePhotoIndex, handleReplayIntro, handleToggleExplode, handleTriggerFireworks]);

  // Camera & Spatial Hand Gesture lifecycle
  const stopCameraLoop = useCallback(() => {
    cameraSessionRef.current += 1;
    if (detectRafRef.current !== null) {
      cancelAnimationFrame(detectRafRef.current);
      detectRafRef.current = null;
    }
    gestureService.stopCamera();
    setCameraActive(false);
    setCameraLoading(false);
    busRef.current.handDetected = false;
    busRef.current.handOpen = false;
    busRef.current.handPinching = false;
    busRef.current.handPinchStrength = 0;
    busRef.current.handPointing = false;
    busRef.current.handPendingDeltaX = 0;
    busRef.current.handVelocityX = 0;
    busRef.current.handSwipeDir = 0;
    busRef.current.gestureHoveredIndex = null;
    busRef.current.gestureFocusedIndex = null;
    setGestureUi({
      detected: false,
      isOpen: false,
      isPinching: false,
      isPointing: false,
      swipeVelocityX: 0,
      focusedPhotoIndex: null,
      hoveredPhotoIndex: null,
      handPosition: { x: 0, y: 0 },
      aimPosition: { x: 0, y: 0 },
    });
  }, []);

  const startCameraLoop = useCallback(
    async (isAutoStart = false) => {
      if (!videoRef.current) return;

      const sessionId = ++cameraSessionRef.current;

      try {
        setCameraLoading(true);
        await gestureService.initialize();
        if (cameraSessionRef.current !== sessionId) return;
        await gestureService.setupCamera(videoRef.current);
        if (cameraSessionRef.current !== sessionId) {
          gestureService.stopCamera();
          return;
        }
        setCameraActive(true);
        setCameraLoading(false);
        if (!isAutoStart) {
          showNotice('手势已开启：张掌散开星云 · 移动星芒光标瞄准照片并捏合抓取 · 松手放回 · 握拳聚树');
        }

        let lastUiSync = 0;

        const loop = async () => {
          if (cameraSessionRef.current !== sessionId) return;
          try {
            const result = await gestureService.detect();
            if (cameraSessionRef.current !== sessionId) return;
            const now = performance.now();

            if (result) {
              busRef.current.handDetected = true;
              busRef.current.handOpen = result.isOpen;
              busRef.current.handPinching = result.isPinching;
              busRef.current.handPinchStrength = result.pinchStrength;
              busRef.current.handPointing = result.isPointing;
              busRef.current.handPosition = result.position;
              busRef.current.handAimPos = result.aimPosition;
              busRef.current.handPendingDeltaX += result.deltaX;
              busRef.current.handVelocityX = result.velocityX;
              if (result.swipeDir !== 0) {
                busRef.current.handSwipeDir = result.swipeDir;
              }

              if (
                busRef.current.growthProgress >= 0.92 &&
                !result.isPinching &&
                !result.isPointing &&
                result.isOpen !== lastHandOpenRef.current
              ) {
                lastHandOpenRef.current = result.isOpen;
                if (result.isOpen) {
                  busRef.current.fireworkBurstNonce += 1;
                  frozenAudioService.playUnleashChime();
                } else {
                  frozenAudioService.playReformChime();
                }
              }

              if (now - lastUiSync > 140) {
                lastUiSync = now;
                setGestureUi({
                  detected: true,
                  isOpen: result.isOpen,
                  isPinching: result.isPinching,
                  isPointing: result.isPointing,
                  swipeVelocityX: result.velocityX,
                  focusedPhotoIndex: busRef.current.gestureFocusedIndex,
                  hoveredPhotoIndex: busRef.current.gestureHoveredIndex,
                  handPosition: result.position,
                  aimPosition: result.aimPosition,
                  opennessRatio: result.opennessRatio,
                });
              }
            } else {
              busRef.current.handDetected = false;
              busRef.current.handPinching = false;
              busRef.current.handPinchStrength = 0;
              busRef.current.handPointing = false;
              busRef.current.handVelocityX = 0;
              busRef.current.handSwipeDir = 0;
              if (now - lastUiSync > 220) {
                lastUiSync = now;
                setGestureUi((prev) =>
                  prev.detected || prev.isPinching || prev.focusedPhotoIndex !== null
                    ? {
                        ...prev,
                        detected: false,
                        isPinching: false,
                        isPointing: false,
                        swipeVelocityX: 0,
                        focusedPhotoIndex: null,
                        hoveredPhotoIndex: null,
                      }
                    : prev
                );
              }
            }
          } catch {
            // Ignore single-frame inference hiccups
          }

          if (cameraSessionRef.current === sessionId) {
            detectRafRef.current = requestAnimationFrame(loop);
          }
        };

        detectRafRef.current = requestAnimationFrame(loop);
      } catch (err) {
        console.warn('Camera initialization skipped or failed:', err);
        stopCameraLoop();
        if (!isAutoStart) {
          showNotice('无法访问摄像头或模型加载失败，您仍可使用鼠标拖拽与底部按钮畅享体验');
        }
      }
    },
    [showNotice, stopCameraLoop]
  );

  // Automatically start spatial hand gesture tracking right on page entry (no manual click needed)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void startCameraLoop(true);
    }, 260);
    return () => {
      window.clearTimeout(timer);
    };
  }, [startCameraLoop]);

  const handleToggleCamera = useCallback(async () => {
    if (cameraActive || cameraLoading) {
      stopCameraLoop();
      showNotice('已关闭空间手势控制');
      return;
    }
    await startCameraLoop(false);
  }, [cameraActive, cameraLoading, showNotice, startCameraLoop, stopCameraLoop]);

  const handleToggleAudio = useCallback(() => {
    audioAutoUnlockedRef.current = true;
    setAudioEnabled((prev) => {
      const next = !prev;
      frozenAudioService.setEnabled(next);
      if (next && !hasCustomAudio && !isGiftMode) {
        showNotice('已开启钢琴伴奏 · 点击「音乐」或拖入音频可播放本地曲目');
      }
      return next;
    });
  }, [hasCustomAudio, isGiftMode, showNotice]);

  const handleSelectPhoto = useCallback((index: number) => {
    frozenAudioService.playPhotoFocusChime();
    setActivePhotoIndex(index);
  }, []);

  return (
    <div
      className="relative w-full h-screen overflow-hidden select-none"
      style={{ backgroundColor: theme.scene.background }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden Folder, Photo Multi-Select & Local Song Inputs */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={handleFolderInputChange}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={handleFilesInputChange}
        className="hidden"
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.flac,.wav,.m4a,.ogg"
        onChange={handleAudioInputChange}
        className="hidden"
      />

      {/* Full-Viewport 3D WebGL Canvas */}
      {!webglLost ? (
        <Canvas
          className="w-full h-full"
          dpr={isSoftwareGl ? 1 : [1, 2]}
          gl={{
            antialias: !isSoftwareGl,
            powerPreference: 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 0.98,
          }}
          onCreated={({ gl }) => {
            gl.outputColorSpace = THREE.SRGBColorSpace;
            const dom = gl.domElement;
            dom.addEventListener('webglcontextlost', (ev) => {
              ev.preventDefault();
              setWebglLost(true);
            });
            dom.addEventListener('webglcontextrestored', () => {
              setWebglLost(false);
            });
          }}
        >
          <PerspectiveCamera makeDefault position={[0, 3.6, 23.2]} fov={45} near={0.1} far={150} />
          <Suspense fallback={null}>
            <SceneStage
              busRef={busRef}
              theme={theme}
              photos={photos}
              isSoftwareGl={isSoftwareGl}
              onSelectPhoto={handleSelectPhoto}
            />
          </Suspense>
        </Canvas>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
          <h2 className="text-2xl font-display font-semibold mb-2">WebGL 上下文暂时中断</h2>
          <p className="text-sm opacity-75 mb-4">点击下方按钮重新唤醒三维画卷</p>
          <button
            type="button"
            onClick={() => setWebglLost(false)}
            className="px-4 py-2 rounded-xl text-sm font-medium bg-pink-300 text-slate-950"
          >
            恢复渲染
          </button>
        </div>
      )}

      {/* Spatial Hand Star Aiming Cursor (only visible while hand is actively tracked) */}
      <GestureAimCursor busRef={busRef} theme={theme} />

      {/* Minimalist Couture Italic Serif Masthead (fades out cleanly in Zen mode) */}
      <div
        className={`fixed top-7 left-8 z-20 pointer-events-none select-none transition-opacity duration-500 ${
          dockCollapsed ? 'opacity-0' : 'opacity-90'
        }`}
      >
        <h1
          className="text-2xl md:text-[31px] italic font-normal tracking-[0.06em] leading-tight whitespace-nowrap"
          style={{
            color: theme.ui.titleColor,
            fontFamily: '"Playfair Display", Georgia, serif',
            textShadow: '0 2px 18px rgba(244, 218, 178, 0.16)',
          }}
        >
          Happy New Year
        </h1>
      </div>

      {/* Inline Transient Notification Toast */}
      {notice && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-30 pointer-events-none max-w-[90vw]">
          <div
            className="px-4 py-2 rounded-full border text-xs font-medium shadow-xl text-center tracking-wide"
            style={{
              backgroundColor: theme.ui.surfaceBg,
              borderColor: theme.ui.borderColor,
              color: theme.ui.titleColor,
            }}
          >
            {notice}
          </div>
        </div>
      )}

      {/* Fullscreen Drag-and-Drop Overlay for Photo Folders & Local Songs */}
      {isDraggingAsset && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center p-8 pointer-events-none"
          style={{ backgroundColor: 'rgba(8, 5, 12, 0.86)' }}
        >
          <div
            className="flex flex-col items-center gap-3 px-10 py-8 rounded-2xl border-2 border-dashed text-center"
            style={{ borderColor: theme.ui.accent }}
          >
            <Upload className="w-10 h-10" style={{ color: theme.ui.accent }} />
            <p className="text-xl font-display font-semibold" style={{ color: theme.ui.titleColor }}>
              松开即可导入照片文件夹或本地音乐
            </p>
            <p className="text-sm" style={{ color: theme.ui.mutedText }}>
              原图拍立得将自动挂满主树 · 音乐将开启实时三频烟花与星河律动
            </p>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <ControlDock
        theme={theme}
        themeId={themeId}
        onSelectTheme={setThemeId}
        onPickFolder={() => folderInputRef.current?.click()}
        onPickFiles={() => filesInputRef.current?.click()}
        onPickAudio={() => audioInputRef.current?.click()}
        isExploded={isExploded}
        onToggleExplode={handleToggleExplode}
        onReplayIntro={handleReplayIntro}
        onTriggerFireworks={handleTriggerFireworks}
        cameraActive={cameraActive}
        cameraLoading={cameraLoading}
        onToggleCamera={handleToggleCamera}
        gestureUi={gestureUi}
        audioEnabled={audioEnabled}
        hasCustomAudio={hasCustomAudio}
        onToggleAudio={handleToggleAudio}
        autoRotate={autoRotate}
        onToggleAutoRotate={() => setAutoRotate((prev) => !prev)}
        onOpenGallery={() => handleSelectPhoto(0)}
        dockCollapsed={dockCollapsed}
        onToggleDock={() => setDockCollapsed((prev) => !prev)}
        photoCount={photos.length}
        isUsingUserFolder={isUsingUserFolder}
        isGiftMode={isGiftMode}
        videoRef={videoRef}
      />

      {/* High-Resolution Photo Lightbox & Full Folder Slideshow */}
      <PhotoLightbox
        photos={photos}
        activeIndex={activePhotoIndex}
        theme={theme}
        onClose={() => setActivePhotoIndex(null)}
        onChangeIndex={(idx) => setActivePhotoIndex(idx)}
      />
    </div>
  );
}