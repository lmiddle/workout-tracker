import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative asset paths, so the built app works from any folder or host.
  base: './',
  plugins: [react()],
  test: { environment: 'node' },
} as any);
