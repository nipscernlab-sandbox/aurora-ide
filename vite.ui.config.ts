// A interface compilada para os testes de tests/ui: a mesma da IDE, com a
// página que põe o motor simulado antes dela.

import { fileURLToPath } from 'node:url';

import { defineConfig, mergeConfig } from 'vite';

import ide from './vite.config.ts';

export default mergeConfig(
  ide,
  defineConfig({
    build: {
      outDir: 'dist-ui',
      rolldownOptions: { input: fileURLToPath(new URL('./tests/ui/index.html', import.meta.url)) },
    },
    preview: { port: 1430, strictPort: true },
  }),
);
