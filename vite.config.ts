import { defineConfig } from 'vite';

// 正式版放在 https://shih0719.github.io/starbreeze-tales/ ，所有檔案都在這個子路徑底下。
// 本機開發維持在根目錄；preview 用來檢查正式版，所以路徑與正式版相同。
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/starbreeze-tales/' : '/',
}));
