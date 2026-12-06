/// <reference types="vite/client" />

declare module 'virtual:bundled-gift-assets' {
  export interface BundledGiftAssets {
    photos: string[];
    musicUrl: string | null;
    musicName: string | null;
    isGiftMode: boolean;
  }

  const bundledGiftAssets: BundledGiftAssets;
  export default bundledGiftAssets;
}
