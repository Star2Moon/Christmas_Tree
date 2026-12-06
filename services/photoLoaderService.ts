import * as THREE from 'three';
import { PhotoItem, TreeThemeConfig } from '../types';

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|avif|gif|bmp)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|wav|flac|m4a|ogg|aac)$/i;

export const isImageFile = (file: File): boolean => {
  if (file.name.startsWith('._')) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return IMAGE_EXTENSIONS.test(file.name);
};

export const isAudioFile = (file: File): boolean => {
  if (file.name.startsWith('._')) return false;
  if (file.type && file.type.startsWith('audio/')) return true;
  return AUDIO_EXTENSIONS.test(file.name);
};

const cleanPhotoTitle = (filename: string): string => {
  const withoutExt = filename.replace(/\.[^/.]+$/, '');
  return withoutExt.replace(/[_-]+/g, ' ').trim() || '罗曼城记忆';
};

export interface DroppedAssets {
  images: File[];
  audioFile: File | null;
}

/**
 * Recursively extracts all image files (supporting whole folders) and any dropped audio file
 * (such as local《因为了解》.mp3/.flac) from a DataTransfer.
 */
export const extractDroppedAssets = async (
  dataTransfer: DataTransfer
): Promise<DroppedAssets> => {
  const images: File[] = [];
  let audioFile: File | null = null;

  const inspectFile = (file: File) => {
    if (isImageFile(file)) {
      images.push(file);
    } else if (!audioFile && isAudioFile(file)) {
      audioFile = file;
    }
  };

  const readEntry = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      await new Promise<void>((resolve) => {
        fileEntry.file(
          (file) => {
            inspectFile(file);
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const readAllEntries = async (): Promise<FileSystemEntry[]> => {
        const all: FileSystemEntry[] = [];
        while (true) {
          const batch = await new Promise<FileSystemEntry[]>((resolve) => {
            reader.readEntries(
              (entries) => resolve(entries),
              () => resolve([])
            );
          });
          if (batch.length === 0) break;
          all.push(...batch);
        }
        return all;
      };
      const entries = await readAllEntries();
      for (const child of entries) {
        await readEntry(child);
      }
    }
  };

  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => Boolean(e));

  if (entries.length > 0) {
    for (const entry of entries) {
      await readEntry(entry);
    }
  } else {
    const rawFiles = Array.from(dataTransfer.files || []);
    rawFiles.forEach(inspectFile);
  }

  return { images, audioFile };
};

/**
 * Converts a list of local image Files into sorted PhotoItems with ObjectURLs.
 */
export const buildPhotoItemsFromFiles = (
  rawFiles: File[],
  folderLabel?: string
): PhotoItem[] => {
  const validFiles = rawFiles
    .filter(isImageFile)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  return validFiles.map((file, idx) => {
    const url = URL.createObjectURL(file);
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const derivedFolder =
      folderLabel ||
      (relPath && relPath.includes('/') ? relPath.split('/')[0] : undefined);

    return {
      id: `user-photo-${idx}-${file.name}-${file.lastModified}`,
      title: cleanPhotoTitle(file.name),
      subtitle: derivedFolder,
      fullUrl: url,
      aspectRatio: 1,
      isObjectUrl: true,
      isDefault: false,
    };
  });
};

/**
 * Converts bundled static URLs discovered inside public/photos/ into PhotoItems
 * (pure blank ivory Polaroid frames & clean gallery counter).
 */
export const buildPhotoItemsFromBundledUrls = (urls: string[]): PhotoItem[] => {
  return urls.map((url, idx) => ({
    id: `bundled-photo-${idx}`,
    title: `照片 ${String(idx + 1).padStart(2, '0')}`,
    fullUrl: url,
    aspectRatio: 1,
    isObjectUrl: false,
    isDefault: false,
  }));
};

export const revokePhotoItems = (items: PhotoItem[]) => {
  items.forEach((item) => {
    if (item.isObjectUrl && item.fullUrl.startsWith('blob:')) {
      URL.revokeObjectURL(item.fullUrl);
    }
  });
};

/**
 * 12 French Cream Winter-Night Editorial Gallery Art Prints (zero external URLs / zero 404s)
 * shown before the user imports their own photo folder.
 */
const DEFAULT_SCENES: Array<{
  title: string;
  subtitle: string;
  palette: [string, string, string];
  motif: 'pinkclouds' | 'starlight' | 'moon' | 'bokeh' | 'snowflake';
}> = [
  { title: '法式雾粉冬夜', subtitle: 'Brume de Rose', palette: ['#1B1420', '#5E3D4F', '#E9CCD5'], motif: 'moon' },
  { title: '奶油香槟月色', subtitle: 'Clair de Lune', palette: ['#18131A', '#57423C', '#F2DEC6'], motif: 'bokeh' },
  { title: '丝绸云雾微光', subtitle: 'Nuage de Soie', palette: ['#201724', '#744D60', '#F1D9E0'], motif: 'pinkclouds' },
  { title: '初雪落于窗棂', subtitle: 'Première Neige', palette: ['#151B26', '#465B72', '#DCE6EF'], motif: 'snowflake' },
  { title: '冬日星尘来信', subtitle: 'Lettre d’Hiver', palette: ['#1A151B', '#684E45', '#F4E3CE'], motif: 'starlight' },
  { title: '月影与玫瑰霜', subtitle: 'Givre & Rose', palette: ['#1D1522', '#6A475A', '#EED5DD'], motif: 'moon' },
  { title: '香槟金丝晚风', subtitle: 'Brise Dorée', palette: ['#191517', '#5E493C', '#EFE0C9'], motif: 'bokeh' },
  { title: '绒雪轻舞时刻', subtitle: 'Danse de Neige', palette: ['#171D28', '#4F647A', '#E4ECF3'], motif: 'snowflake' },
  { title: '暮色焦外梦境', subtitle: 'Rêve Crépuscule', palette: ['#1F1723', '#6E4C5E', '#ECD4DC'], motif: 'pinkclouds' },
  { title: '烛光与白山茶', subtitle: 'Camélia Blanc', palette: ['#1C171B', '#60494A', '#F3E5D8'], motif: 'starlight' },
  { title: '冬夜星河私藏', subtitle: 'Nuit Étoilée', palette: ['#161A24', '#4B5B73', '#E0E5F0'], motif: 'moon' },
  { title: '暖雾与香槟雪', subtitle: 'Neige Champagne', palette: ['#1B161C', '#684D52', '#F4E2D0'], motif: 'bokeh' },
];

const drawSnowflake = (ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) => {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    ctx.stroke();

    ctx.lineWidth = 2;
    for (const frac of [0.42, 0.72]) {
      const y = -r * frac;
      const bLen = r * (0.28 - frac * 0.1);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(-bLen, y - bLen * 0.65);
      ctx.moveTo(0, y);
      ctx.lineTo(bLen, y - bLen * 0.65);
      ctx.stroke();
    }
  }
  ctx.restore();
};

const renderDefaultSceneDataUrl = (scene: (typeof DEFAULT_SCENES)[number], idx: number): string => {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const grad = ctx.createLinearGradient(0, 0, size * 0.2, size);
  grad.addColorStop(0, scene.palette[0]);
  grad.addColorStop(0.58, scene.palette[1]);
  grad.addColorStop(1, scene.palette[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Soft French filmic moonlight wash
  const radial = ctx.createRadialGradient(size * 0.52, size * 0.4, 18, size * 0.52, size * 0.4, size * 0.62);
  radial.addColorStop(0, 'rgba(255, 248, 240, 0.34)');
  radial.addColorStop(0.5, 'rgba(235, 198, 210, 0.14)');
  radial.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  // Delicate sparse fine dust stars
  for (let s = 0; s < 32; s++) {
    const sx = ((idx * 97 + s * 67) % 480) + 16;
    const sy = ((idx * 53 + s * 89) % 340) + 16;
    const sr = (s % 2) * 0.8 + 0.7;
    ctx.fillStyle = `rgba(255, 248, 242, ${0.22 + (s % 4) * 0.12})`;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  if (scene.motif === 'starlight') {
    // Minimalist gilded 4-point couture starlight with thin concentric halo
    ctx.strokeStyle = 'rgba(250, 238, 224, 0.35)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(256, 248, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 248, 238, 0.92)';
    ctx.beginPath();
    ctx.moveTo(256, 120);
    ctx.quadraticCurveTo(260, 240, 368, 248);
    ctx.quadraticCurveTo(260, 256, 256, 376);
    ctx.quadraticCurveTo(252, 256, 144, 248);
    ctx.quadraticCurveTo(252, 240, 256, 120);
    ctx.closePath();
    ctx.fill();
  } else if (scene.motif === 'pinkclouds') {
    for (let wave = 0; wave < 4; wave++) {
      const wg = ctx.createLinearGradient(0, 155 + wave * 42, size, 290 + wave * 38);
      wg.addColorStop(0, 'rgba(235, 198, 210, 0)');
      wg.addColorStop(0.45, 'rgba(248, 226, 232, 0.44)');
      wg.addColorStop(0.78, 'rgba(244, 224, 200, 0.32)');
      wg.addColorStop(1, 'rgba(235, 198, 210, 0)');
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(0, 255 + wave * 32);
      for (let x = 0; x <= size; x += 24) {
        const y = 195 + wave * 30 + Math.sin(x * 0.015 + wave * 1.4 + idx) * 34;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(size, 375);
      ctx.lineTo(0, 375);
      ctx.closePath();
      ctx.fill();
    }
  } else if (scene.motif === 'bokeh') {
    // Creamy 50mm f/1.4 floating warm champagne & rose bokeh orbs
    for (let b = 0; b < 18; b++) {
      const bx = ((b * 83 + idx * 41) % 420) + 46;
      const by = ((b * 67 + idx * 59) % 390) + 56;
      const br = 22 + (b % 5) * 14;
      const bg = ctx.createRadialGradient(bx, by, br * 0.1, bx, by, br);
      const isChampagne = b % 2 === 0;
      bg.addColorStop(0, isChampagne ? 'rgba(255, 245, 228, 0.34)' : 'rgba(244, 204, 218, 0.32)');
      bg.addColorStop(0.72, isChampagne ? 'rgba(242, 216, 182, 0.16)' : 'rgba(232, 184, 202, 0.15)');
      bg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (scene.motif === 'snowflake') {
    drawSnowflake(ctx, size * 0.5, size * 0.48, 122, 'rgba(252, 248, 244, 0.88)');
    drawSnowflake(ctx, size * 0.24, size * 0.26, 28, 'rgba(244, 224, 212, 0.48)');
    drawSnowflake(ctx, size * 0.78, size * 0.72, 34, 'rgba(220, 232, 244, 0.45)');
  } else {
    // Soft haloed French winter full moon over misty dusk
    const halo = ctx.createRadialGradient(256, 212, 48, 256, 212, 175);
    halo.addColorStop(0, 'rgba(255, 248, 238, 0.52)');
    halo.addColorStop(0.45, 'rgba(244, 214, 206, 0.22)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = 'rgba(255, 250, 242, 0.94)';
    ctx.beginPath();
    ctx.arc(256, 212, 66, 0, Math.PI * 2);
    ctx.fill();

    // Soft misty veil across horizon
    const mist = ctx.createLinearGradient(0, 320, 0, size);
    mist.addColorStop(0, 'rgba(24, 18, 28, 0)');
    mist.addColorStop(1, 'rgba(24, 18, 28, 0.62)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 320, size, 192);
  }

  return canvas.toDataURL('image/jpeg', 0.9);
};

let cachedDefaults: PhotoItem[] | null = null;

export const getDefaultFrozenPhotos = (): PhotoItem[] => {
  if (cachedDefaults) return cachedDefaults;
  cachedDefaults = DEFAULT_SCENES.map((scene, idx) => ({
    id: `romance-default-${idx}`,
    title: scene.title,
    subtitle: scene.subtitle,
    fullUrl: renderDefaultSceneDataUrl(scene, idx),
    aspectRatio: 1,
    isObjectUrl: false,
    isDefault: true,
  }));
  return cachedDefaults;
};

/**
 * Generates an anisotropic, SRGB-accurate archival Ivory-Linen Museum Gallery Polaroid
 * CanvasTexture — generous crisp blank ivory margins, subtle cotton paper feel, zero text clutter.
 */
export const createPolaroidCardTexture = async (
  photo: PhotoItem,
  _index: number,
  theme: TreeThemeConfig,
  maxAnisotropy: number
): Promise<THREE.CanvasTexture> => {
  const width = 384;
  const height = 456;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // 1. Pure Archival Warm-Ivory Matte Cotton Paper (blank classic Polaroid chin)
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#FEFCFA');
  bgGrad.addColorStop(0.55, theme.polaroid.frameTint);
  bgGrad.addColorStop(1, '#F5EFE8');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Whisper-thin archival paper edge
  ctx.strokeStyle = 'rgba(165, 145, 138, 0.18)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  // Classic Gallery Polaroid photo window with pure generous white bottom chin (90px)
  const padX = 24;
  const padTop = 24;
  const imgW = width - padX * 2;
  const imgH = 342;

  ctx.fillStyle = '#19141C';
  ctx.fillRect(padX, padTop, imgW, imgH);

  // 2. Load actual photo & center-crop cleanly (object-fit: cover)
  await new Promise<void>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      const srcRatio = srcW / Math.max(1, srcH);
      const dstRatio = imgW / imgH;

      let sx = 0;
      let sy = 0;
      let sw = srcW;
      let sh = srcH;

      if (srcRatio > dstRatio) {
        sw = srcH * dstRatio;
        sx = (srcW - sw) * 0.5;
      } else {
        sh = srcW / dstRatio;
        sy = (srcH - sh) * 0.5;
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(padX, padTop, imgW, imgH);
      ctx.clip();
      ctx.drawImage(img, sx, sy, sw, sh, padX, padTop, imgW, imgH);

      // Whisper-soft analog satin sheen on upper-left corner
      const gloss = ctx.createLinearGradient(padX, padTop, padX + imgW * 0.65, padTop + imgH * 0.45);
      gloss.addColorStop(0, 'rgba(255, 252, 248, 0.11)');
      gloss.addColorStop(0.55, 'rgba(255, 252, 248, 0.02)');
      gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = gloss;
      ctx.fillRect(padX, padTop, imgW, imgH);
      ctx.restore();

      resolve();
    };
    img.onerror = () => {
      const fb = ctx.createLinearGradient(padX, padTop, padX + imgW, padTop + imgH);
      fb.addColorStop(0, '#241B26');
      fb.addColorStop(1, '#D8B0BC');
      ctx.fillStyle = fb;
      ctx.fillRect(padX, padTop, imgW, imgH);
      resolve();
    };
    img.src = photo.fullUrl;
  });

  // Delicate warm-taupe inset hairline around the photograph
  ctx.strokeStyle = 'rgba(130, 110, 108, 0.22)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(padX, padTop, imgW, imgH);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;

  return texture;
};
