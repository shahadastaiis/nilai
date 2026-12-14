import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // PENTING: base './' membuat path aset menjadi relatif (misal: "./assets/...")
  // agar tetap aman saat deploy di subfolder maupun root cPanel
  base: './',
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/chunks/[name]-[hash].js',
        chunkFileNames: 'assets/chunks/[name]-[hash].js',
        assetFileNames: 'assets/chunks/[name]-[hash].[ext]',
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('node_modules')) {
            if (normalized.includes('exceljs')) return 'vendor-exceljs';
            if (normalized.includes('jszip')) return 'vendor-jszip';
            if (normalized.includes('sweetalert2')) return 'vendor-swal';
            return 'vendor-core';
          }
          if (normalized.includes('/utils/uthmanicFontDataUri')) return 'app-exam-font';
          if (
            normalized.includes('/components/ExamQuestionManager') ||
            normalized.includes('/components/exam/') ||
            normalized.includes('/utils/examWordHelper')
          ) {
            return 'app-exam-module';
          }
          if (
            normalized.includes('/components/AdminDashboard') ||
            normalized.includes('/components/admin/')
          ) {
            return 'app-admin-module';
          }
        }
      }
    }
  }
});
