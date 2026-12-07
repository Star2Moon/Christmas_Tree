import React, { useEffect, useRef } from 'react';
import { AnimationBus, TreeThemeConfig } from '../types';

interface GestureAimCursorProps {
  busRef: React.MutableRefObject<AnimationBus>;
  theme: TreeThemeConfig;
}

/**
 * Zero-React-Rerender Spatial Hand Star Cursor (Video 2 Aiming & Pinch Reticle):
 * - Follows `busRef.current.handAimPos` directly at 60fps via compositor-only `transform` & `opacity`
 * - Expands gently when hovering a Polaroid target, contracts crisply when thumb & index pinch
 * - Automatically fades to 0 when no hand is detected or lightbox is open
 */
export const GestureAimCursor: React.FC<GestureAimCursorProps> = ({ busRef, theme }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const starRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    let smoothPxX = window.innerWidth * 0.5;
    let smoothPxY = window.innerHeight * 0.5;
    let smoothOpacity = 0;
    let smoothRingScale = 1;

    const tick = () => {
      const bus = busRef.current;
      const visible = bus.handDetected && !bus.lightboxOpen;
      const targetOpacity = visible ? 1 : 0;
      smoothOpacity += (targetOpacity - smoothOpacity) * 0.22;

      if (rootRef.current) {
        if (smoothOpacity < 0.01) {
          rootRef.current.style.opacity = '0';
        } else {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const targetX = (bus.handAimPos.x * 0.5 + 0.5) * vw;
          const targetY = (-bus.handAimPos.y * 0.5 + 0.5) * vh;

          smoothPxX += (targetX - smoothPxX) * 0.35;
          smoothPxY += (targetY - smoothPxY) * 0.35;

          rootRef.current.style.opacity = smoothOpacity.toFixed(3);
          rootRef.current.style.transform = `translate3d(${smoothPxX.toFixed(1)}px, ${smoothPxY.toFixed(1)}px, 0)`;

          const isGrabbing = bus.handPinching || bus.gestureFocusedIndex !== null;
          const isHoveringPhoto = bus.gestureHoveredIndex !== null;

          // Subtle ring breathe: expands on photo lock (1.28), squeezes crisply on pinch (0.64)
          const pinchSqueeze = 1 - bus.handPinchStrength * 0.26;
          const desiredRingScale = isGrabbing
            ? 0.62
            : isHoveringPhoto
            ? 1.28 * pinchSqueeze
            : 1.0 * pinchSqueeze;

          smoothRingScale += (desiredRingScale - smoothRingScale) * 0.26;

          if (ringRef.current) {
            ringRef.current.style.transform = `translate(-50%, -50%) scale(${smoothRingScale.toFixed(3)})`;
            ringRef.current.style.borderColor = isGrabbing
              ? theme.star.core
              : isHoveringPhoto
              ? theme.pedestal.ring
              : 'rgba(244, 218, 178, 0.52)';
          }

          if (starRef.current) {
            const starScale = isGrabbing ? 1.25 : isHoveringPhoto ? 1.12 : 0.94;
            starRef.current.style.transform = `translate(-50%, -50%) scale(${starScale})`;
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [busRef, theme.pedestal.ring, theme.star.core]);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="fixed top-0 left-0 z-20 pointer-events-none will-change-transform"
      style={{ opacity: 0 }}
    >
      {/* Gossamer Champagne Aiming Ring */}
      <div
        ref={ringRef}
        className="absolute top-0 left-0 w-9 h-9 rounded-full border transition-colors duration-150"
        style={{
          borderColor: 'rgba(244, 218, 178, 0.52)',
          boxShadow: '0 0 16px rgba(242, 209, 150, 0.26)',
        }}
      />

      {/* Crisp 4-Point Diamond Star Core */}
      <svg
        ref={starRef}
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        className="absolute top-0 left-0"
        style={{
          filter: 'drop-shadow(0 0 6px rgba(255, 250, 238, 0.85))',
        }}
      >
        <path
          d="M12 1L13.9 10.1L23 12L13.9 13.9L12 23L10.1 13.9L1 12L10.1 10.1L12 1Z"
          fill={theme.star.core}
        />
      </svg>
    </div>
  );
};
