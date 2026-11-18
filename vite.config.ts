export default {
  clearScreen: false,
  base: './',
  server: { port: 1420, strictPort: true },
  build: {
    target: 'es2022',
    outDir: 'dist-web-release-0.3',
    emptyOutDir: false,
    rollupOptions: { output: { entryFileNames: 'assets/edgenote.js', assetFileNames: 'assets/[name][extname]' } }
  }
};
