import { existsSync } from 'node:fs';

const localRoot = process.platform === 'win32' && existsSync(new URL('./.cargo/config.toml', import.meta.url))
  && existsSync('F:/10_AI/Cache/PersonalBuilds')
  ? 'F:/10_AI/Cache/PersonalBuilds/EdgeNote'
  : undefined;

export default {
  clearScreen: false,
  base: './',
  cacheDir: localRoot && localRoot + '/vite-cache',
  server: { port: 1420, strictPort: true },
  build: {
    target: 'es2022',
    outDir: process.env.EDGENOTE_WEB_DIST ?? (localRoot ? localRoot + '/web-dist' : 'dist-web-release-0.3'),
    emptyOutDir: false,
    rollupOptions: { output: { entryFileNames: 'assets/edgenote.js', assetFileNames: 'assets/[name][extname]' } }
  }
};
