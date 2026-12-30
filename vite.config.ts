import { defineConfig } from 'vite';
import { legacyVfx } from './scripts/legacy-vfx.mjs';

export default defineConfig({
  plugins: [legacyVfx()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three-core', test: /\/three\/build\/three\.core\.js$/ },
            { name: 'three-renderer', test: /\/three\/build\/three\.module\.js$/ },
            { name: 'vfx', test: /\/vendor\/vfx\// },
          ],
        },
      },
    },
  },
});
