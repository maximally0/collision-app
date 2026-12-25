import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
export default defineConfig({
  plugins: [react()],
  appType: 'mpa',
  server: {headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}, host:'127.0.0.1' },
  preview: {headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}, host:'127.0.0.1' },
  worker: {format:'es'},
  optimizeDeps: {exclude:['@huggingface/transformers','onnxruntime-web','pdfjs-dist']},
  build: {
    target: 'es2022',
    license: {fileName:'third-party-licenses.md'},
    chunkSizeWarningLimit: 850,
    rolldownOptions: {input:{home:resolve('index.html'),reader:resolve('app/index.html')}},
  },
})
