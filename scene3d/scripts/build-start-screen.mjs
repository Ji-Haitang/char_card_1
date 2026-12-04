import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { isolateRenderRng } from './isolate-render-rng.mjs'

// The title reuses scene helpers and the published model, without changing the
// game's immutable release/current pointer. Run from any working directory.
const projectRoot = fileURLToPath(new URL('../../', import.meta.url))
const root = path.join(projectRoot, 'scene3d')
await build({
  root,
  configFile: false,
  publicDir: false,
  base: './',
  plugins: [isolateRenderRng({ projectRoot })],
  build: {
    outDir: path.join(projectRoot, 'assets', 'start-screen3d'),
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    sourcemap: false,
    lib: { entry: path.join(root, 'src', 'start-screen.js'), formats: ['es'], fileName: () => 'entry.mjs' },
    rolldownOptions: {
      preserveEntrySignatures: 'strict',
      output: { chunkFileNames: 'chunks/[name]-[hash].mjs' },
    },
  },
})
