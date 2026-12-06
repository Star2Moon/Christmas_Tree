import fs from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const VIRTUAL_MODULE_ID = 'virtual:bundled-gift-assets';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_MODULE_ID;
const IMAGE_RE = /\.(jpe?g|png|webp|avif|gif|bmp)$/i;
const AUDIO_RE = /\.(mp3|wav|flac|m4a|ogg|aac)$/i;

function scanBundledGiftAssets(rootDir: string) {
  const photosDir = path.resolve(rootDir, 'public/photos');
  const musicDir = path.resolve(rootDir, 'public/music');

  let photos: string[] = [];
  if (fs.existsSync(photosDir)) {
    photos = fs
      .readdirSync(photosDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && IMAGE_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
      .map((name) => `./photos/${encodeURIComponent(name)}`);
  }

  let musicUrl: string | null = null;
  let musicName: string | null = null;
  if (fs.existsSync(musicDir)) {
    const audioFiles = fs
      .readdirSync(musicDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.') && AUDIO_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    if (audioFiles.length > 0) {
      const first = audioFiles[0];
      musicUrl = `./music/${encodeURIComponent(first)}`;
      musicName = first.replace(/\.[^/.]+$/, '').trim() || '新年专属配乐';
    }
  }

  const isGiftMode = photos.length > 0 || musicUrl !== null;
  return { photos, musicUrl, musicName, isGiftMode };
}

function bundledGiftAssetsPlugin(): Plugin {
  let rootDir = __dirname;

  return {
    name: 'bundled-gift-assets',
    configResolved(config) {
      rootDir = config.root;
    },
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_ID;
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        const data = scanBundledGiftAssets(rootDir);
        return `export default ${JSON.stringify(data)};`;
      }
      return null;
    },
    configureServer(server) {
      const photosDir = path.resolve(rootDir, 'public/photos');
      const musicDir = path.resolve(rootDir, 'public/music');
      server.watcher.add([photosDir, musicDir]);

      const onAssetChange = (changedPath: string) => {
        if (changedPath.startsWith(photosDir) || changedPath.startsWith(musicDir)) {
          const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
          }
          server.ws.send({ type: 'full-reload' });
        }
      };

      server.watcher.on('add', onAssetChange);
      server.watcher.on('unlink', onAssetChange);
    },
  };
}

export default defineConfig(({ command }) => {
  return {
    base: command === 'build' ? './' : '/',
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [react(), bundledGiftAssetsPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
  };
});
