import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Pause, X } from 'lucide-react';
import { PhotoItem, TreeThemeConfig } from '../types';

interface PhotoLightboxProps {
  photos: PhotoItem[];
  activeIndex: number | null;
  theme: TreeThemeConfig;
  onClose: () => void;
  onChangeIndex: (index: number) => void;
}

export const PhotoLightbox: React.FC<PhotoLightboxProps> = ({
  photos,
  activeIndex,
  theme,
  onClose,
  onChangeIndex,
}) => {
  const [slideshow, setSlideshow] = useState(false);

  const isOpen = activeIndex !== null && photos.length > 0;
  const safeIndex = isOpen ? ((activeIndex % photos.length) + photos.length) % photos.length : 0;
  const current = isOpen ? photos[safeIndex] : null;

  useEffect(() => {
    if (!isOpen) {
      setSlideshow(false);
      return;
    }

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        onChangeIndex((safeIndex + 1) % photos.length);
      } else if (e.key === 'ArrowLeft') {
        onChangeIndex((safeIndex - 1 + photos.length) % photos.length);
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, safeIndex, photos.length, onClose, onChangeIndex]);

  useEffect(() => {
    if (!isOpen || !slideshow || photos.length <= 1) return;
    const id = window.setInterval(() => {
      onChangeIndex((safeIndex + 1) % photos.length);
    }, 3600);
    return () => window.clearInterval(id);
  }, [isOpen, slideshow, safeIndex, photos.length, onChangeIndex]);

  if (!isOpen || !current) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col justify-between p-5 md:p-8"
      style={{ backgroundColor: 'rgba(3, 9, 20, 0.94)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="照片高清预览"
    >
      {/* Top Bar */}
      <div
        className="flex items-center justify-between gap-6 max-w-6xl w-full mx-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          {current.isDefault ? (
            <>
              <h2
                className="text-lg md:text-xl font-display font-semibold truncate"
                style={{ color: theme.ui.titleColor }}
              >
                {current.title}
              </h2>
              <p
                className="text-xs mt-1 tabular-nums flex items-center gap-2"
                style={{ color: theme.ui.mutedText }}
              >
                <span>
                  {String(safeIndex + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
                </span>
                {current.subtitle && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{current.subtitle}</span>
                  </>
                )}
              </p>
            </>
          ) : (
            <p
              className="text-sm md:text-base tabular-nums tracking-[0.14em]"
              style={{ color: theme.ui.titleColor }}
            >
              {String(safeIndex + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {photos.length > 1 && (
            <button
              type="button"
              onClick={() => setSlideshow((prev) => !prev)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-white/15 text-slate-100 hover:bg-white/10 transition-colors whitespace-nowrap"
            >
              {slideshow ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{slideshow ? '暂停巡游' : '幻灯片巡游'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭预览"
            className="p-2 rounded-xl border border-white/15 text-slate-200 hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main High-Res Photo Stage */}
      <div
        className="relative flex-1 flex items-center justify-center my-4 max-w-6xl w-full mx-auto min-h-0"
        onClick={(e) => e.stopPropagation()}
      >
        {photos.length > 1 && (
          <button
            type="button"
            onClick={() => onChangeIndex((safeIndex - 1 + photos.length) % photos.length)}
            aria-label="上一张"
            className="absolute left-0 md:left-2 z-10 p-3 rounded-full border border-white/15 bg-black/55 text-white hover:bg-white/15 transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          className="relative max-h-full max-w-[82vw] md:max-w-[74vw] p-2.5 md:p-3.5 rounded-2xl border shadow-2xl flex items-center justify-center"
          style={{
            backgroundColor: theme.ui.surfaceBg,
            borderColor: theme.ui.borderColor,
          }}
        >
          <img
            src={current.fullUrl}
            alt={current.title}
            referrerPolicy="no-referrer"
            className="max-h-[64vh] max-w-full object-contain rounded-xl select-none"
          />
        </div>

        {photos.length > 1 && (
          <button
            type="button"
            onClick={() => onChangeIndex((safeIndex + 1) % photos.length)}
            aria-label="下一张"
            className="absolute right-0 md:right-2 z-10 p-3 rounded-full border border-white/15 bg-black/55 text-white hover:bg-white/15 transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip for instant jump across ALL folder photos */}
      {photos.length > 1 && (
        <div
          className="max-w-5xl w-full mx-auto overflow-x-auto pb-1"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2 w-max mx-auto px-2">
            {photos.map((photo, idx) => {
              const active = idx === safeIndex;
              return (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => onChangeIndex(idx)}
                  className={`relative w-12 h-12 rounded-lg overflow-hidden border-2 transition-transform shrink-0 ${
                    active
                      ? 'scale-105 opacity-100'
                      : 'border-transparent opacity-50 hover:opacity-90'
                  }`}
                  style={{
                    borderColor: active ? theme.ui.accent : 'transparent',
                  }}
                  title={photo.isDefault ? photo.title : `第 ${idx + 1} 张`}
                >
                  <img
                    src={photo.fullUrl}
                    alt={photo.isDefault ? photo.title : `照片 ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
