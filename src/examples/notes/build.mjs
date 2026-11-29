import { join } from 'node:path';
import { cp } from 'node:fs/promises';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';

for (const ui of ['access', 'verification', 'vue', 'react']) {
  await build({
    configFile: false,
    root: join(import.meta.dirname, 'ui', ui),
    base: ui === 'access' ? '/access/' : '/',
    plugins: ui === 'vue' ? [vue()] : [],
    build: { outDir: join(import.meta.dirname, 'dist', 'ui', ui), emptyOutDir: true },
  });
  if (ui === 'vue' || ui === 'react') {
    const output = join(import.meta.dirname, 'dist', 'ui');
    await cp(join(output, 'access'), join(output, ui, 'access'), { recursive: true });
  }
}
