import { defineConfig } from 'vite';
import { legacyVfx } from './scripts/legacy-vfx.mjs';

// 正式版放在 https://shih0719.github.io/starbreeze-tales/ ，所有檔案都在這個子路徑底下。
// 本機開發維持在根目錄；preview 用來檢查正式版，所以路徑與正式版相同。
export default defineConfig(({ command, isPreview }) => ({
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
  base: command === 'build' || isPreview ? '/starbreeze-tales/' : '/',
}));
