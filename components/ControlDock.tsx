import React from 'react';
import {
  FolderOpen,
  Sparkles,
  Hand,
  HandMetal,
  Volume2,
  VolumeX,
  Images,
  ChevronDown,
  ChevronUp,
  RotateCw,
  Pause,
  CameraOff,
  Music,
  Zap,
  Star,
  Flame,
} from 'lucide-react';
import { HandGestureState, ThemeId, TopperStyle, TreeThemeConfig } from '../types';
import { THEME_LIST } from '../utils/themes';

interface ControlDockProps {
  theme: TreeThemeConfig;
  themeId: ThemeId;
  onSelectTheme: (id: ThemeId) => void;
  topperStyle: TopperStyle;
  onToggleTopper: () => void;
  onPickFolder: () => void;
  onPickFiles: () => void;
  onPickAudio: () => void;
  isExploded: boolean;
  onToggleExplode: () => void;
  onTriggerFireworks: () => void;
  cameraActive: boolean;
  cameraLoading: boolean;
  onToggleCamera: () => void;
  gestureUi: HandGestureState;
  audioEnabled: boolean;
  hasCustomAudio: boolean;
  onToggleAudio: () => void;
  autoRotate: boolean;
  onToggleAutoRotate: () => void;
  onOpenGallery: () => void;
  dockCollapsed: boolean;
  onToggleDock: () => void;
  photoCount: number;
  isUsingUserFolder: boolean;
  isGiftMode: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

export const ControlDock: React.FC<ControlDockProps> = ({
  theme,
  themeId,
  onSelectTheme,
  topperStyle,
  onToggleTopper,
  onPickFolder,
  onPickFiles,
  onPickAudio,
  isExploded,
  onToggleExplode,
  onTriggerFireworks,
  cameraActive,
  cameraLoading,
  onToggleCamera,
  gestureUi,
  audioEnabled,
  hasCustomAudio,
  onToggleAudio,
  autoRotate,
  onToggleAutoRotate,
  onOpenGallery,
  dockCollapsed,
  onToggleDock,
  photoCount,
  isUsingUserFolder,
  isGiftMode,
  videoRef,
}) => {
  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[96vw] pointer-events-none">
      {/* Off-screen invisible video element keeps WebRTC stream decoding cleanly for background gesture tracking */}
      <video
        ref={videoRef}
        aria-hidden="true"
        tabIndex={-1}
        className="fixed -left-[9999px] top-0 w-px h-px opacity-0 pointer-events-none"
        muted
        playsInline
        width={320}
        height={240}
      />

      {/* Whisper-Minimal Zen Mode Toggle */}
      <button
        type="button"
        onClick={onToggleDock}
        aria-label={dockCollapsed ? '展开控制栏' : '收起控制栏'}
        className="pointer-events-auto mb-2 flex items-center gap-1 px-3 py-1 rounded-full text-[11px] tracking-wider border transition-opacity opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40 whitespace-nowrap shrink-0"
        style={{
          backgroundColor: theme.ui.surfaceBg,
          borderColor: theme.ui.borderColor,
          color: theme.ui.mutedText,
        }}
      >
        {dockCollapsed ? (
          <>
            <ChevronUp className="w-3 h-3" />
            <span>展开</span>
          </>
        ) : (
          <>
            <ChevronDown className="w-3 h-3" />
            <span>纯净模式</span>
          </>
        )}
      </button>

      {/* Airy Editorial Gallery Floating Capsule Dock (No backdrop-filter over WebGL) */}
      <div
        className={`pointer-events-auto transition-all duration-300 ease-out overflow-x-auto max-w-full rounded-full border shadow-2xl ${
          dockCollapsed
            ? 'opacity-0 translate-y-6 pointer-events-none max-h-0 border-transparent'
            : 'opacity-100 translate-y-0 max-h-20'
        }`}
        style={{
          backgroundColor: theme.ui.surfaceBg,
          borderColor: theme.ui.borderColor,
        }}
      >
        <div className="flex items-center gap-1.5 px-2.5 py-2">
          {!isGiftMode && (
            <>
              {/* 1. Primary Gallery Action: Import Photo Folder */}
              <button
                type="button"
                onClick={onPickFolder}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium tracking-wide transition-transform active:scale-[0.98] hover:brightness-105 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: theme.ui.accent,
                  color: theme.ui.accentText,
                }}
                title="导入本地照片文件夹，生成画廊拍立得挂满主树"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{isUsingUserFolder ? '更换相册' : '导入照片'}</span>
              </button>

              {/* Secondary photo multi-select */}
              <button
                type="button"
                onClick={onPickFiles}
                className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs text-stone-200/85 hover:text-white hover:bg-white/8 transition-colors whitespace-nowrap shrink-0"
                title="多选单张照片"
              >
                <Images className="w-3.5 h-3.5 opacity-80" />
                <span>多选</span>
              </button>

              {/* 2. Local Music Import */}
              <button
                type="button"
                onClick={onPickAudio}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs transition-colors whitespace-nowrap shrink-0 ${
                  hasCustomAudio
                    ? 'bg-white/12 text-stone-100'
                    : 'text-stone-200/85 hover:text-white hover:bg-white/8'
                }`}
                title="导入本地音乐文件"
              >
                <Music className="w-3.5 h-3.5 opacity-80" />
                <span>{hasCustomAudio ? '换曲' : '音乐'}</span>
              </button>

              <div className="h-4 w-px bg-white/12 mx-0.5 shrink-0" aria-hidden="true" />
            </>
          )}

          {/* 3. Morph Toggle */}
          <button
            type="button"
            onClick={onToggleExplode}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs transition-colors whitespace-nowrap shrink-0 ${
              isExploded
                ? 'bg-white/15 text-white'
                : 'text-stone-200/85 hover:text-white hover:bg-white/8'
            }`}
            title="切换聚合成树与星尘绽放（Space）"
          >
            <Sparkles className="w-3.5 h-3.5 opacity-85" />
            <span>{isExploded ? '聚树' : '绽放'}</span>
          </button>

          {/* 4. Distant Romantic Fireworks */}
          <button
            type="button"
            onClick={onTriggerFireworks}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs text-stone-200/85 hover:text-white hover:bg-white/8 transition-colors whitespace-nowrap shrink-0"
            title="绽放远景浪漫光丝烟花（快捷键 F）"
          >
            <Flame className="w-3.5 h-3.5 opacity-85" />
            <span>烟花</span>
          </button>

          {/* 5. Invisible Background Hand Gesture Toggle */}
          <button
            type="button"
            onClick={onToggleCamera}
            disabled={cameraLoading}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
              cameraActive
                ? 'bg-white/15 text-white'
                : 'text-stone-200/85 hover:text-white hover:bg-white/8'
            }`}
            title="开启或关闭后台手势控制（无摄像头预览画面）"
          >
            {cameraActive ? (
              <CameraOff className="w-3.5 h-3.5" />
            ) : gestureUi.isOpen ? (
              <Hand className="w-3.5 h-3.5 opacity-85" />
            ) : (
              <HandMetal className="w-3.5 h-3.5 opacity-85" />
            )}
            <span>
              {cameraLoading ? '加载中…' : cameraActive ? '关闭手势' : '手势'}
            </span>
          </button>

          <div className="h-4 w-px bg-white/12 mx-0.5 shrink-0" aria-hidden="true" />

          {/* 6. Editorial Palette Switcher */}
          <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-white/[0.04] shrink-0">
            {THEME_LIST.map((item) => {
              const active = item.id === themeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTheme(item.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'bg-white/14 text-white' : 'text-stone-300/80 hover:text-white'
                  }`}
                  title={`${item.name} · ${item.subtitle}`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/35 shrink-0"
                    style={{
                      background: `linear-gradient(135deg, ${item.swatch[1]}, ${item.swatch[2]})`,
                    }}
                  />
                  <span className="hidden lg:inline">{item.name}</span>
                </button>
              );
            })}
          </div>

          {/* 7. Dual Topper Toggle */}
          <button
            type="button"
            onClick={onToggleTopper}
            className="p-1.5 rounded-full text-stone-200/80 hover:text-white hover:bg-white/8 transition-colors shrink-0"
            title={topperStyle === 'lightning' ? '切换星芒树顶' : '切换闪电树顶'}
            aria-label={topperStyle === 'lightning' ? '切换星芒树顶' : '切换闪电树顶'}
          >
            {topperStyle === 'lightning' ? (
              <Zap className="w-3.5 h-3.5" />
            ) : (
              <Star className="w-3.5 h-3.5" />
            )}
          </button>

          <div className="h-4 w-px bg-white/12 mx-0.5 shrink-0" aria-hidden="true" />

          {/* 8. Gallery Lightbox */}
          <button
            type="button"
            onClick={onOpenGallery}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs text-stone-200/85 hover:text-white hover:bg-white/8 transition-colors whitespace-nowrap shrink-0 tabular-nums"
            title="打开全屏相册灯箱"
          >
            <span>画廊</span>
            <span className="opacity-60">{photoCount}</span>
          </button>

          {/* 9. Auto-Rotate Toggle */}
          <button
            type="button"
            onClick={onToggleAutoRotate}
            aria-label={autoRotate ? '暂停旋转' : '自动旋转'}
            title={autoRotate ? '暂停旋转' : '自动旋转'}
            className={`p-1.5 rounded-full transition-colors shrink-0 ${
              autoRotate ? 'text-white bg-white/10' : 'text-stone-400 hover:text-white'
            }`}
          >
            {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <RotateCw className="w-3.5 h-3.5" />}
          </button>

          {/* 10. Audio Toggle */}
          <button
            type="button"
            data-audio-toggle="true"
            onClick={onToggleAudio}
            aria-label={audioEnabled ? '静音' : '播放音乐'}
            title={audioEnabled ? '暂停音乐' : '播放伴奏或已导入音频'}
            className={`p-1.5 rounded-full transition-colors shrink-0 ${
              audioEnabled ? 'text-white bg-white/14' : 'text-stone-400 hover:text-white'
            }`}
          >
            {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
};
