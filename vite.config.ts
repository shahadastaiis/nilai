
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // PENTING: base './' membuat path aset menjadi relatif (misal: "./assets/..." bukan "/assets/...")
  // Ini memperbaiki masalah layar putih (blank screen) saat deploy di subfolder cPanel
  base: './',
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true
  },
  preview: {
    port: Number(process.env.PORT) || 8080,
    host: '0.0.0.0',
    allowedHosts: true
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Simpan entry & chunk di assets/chunks/ agar tidak pernah terhapus oleh
        // pembersihan batch deploy.php pada folder assets/ level atas di cPanel
        entryFileNames: 'assets/chunks/[name]-[hash].js',
        chunkFileNames: 'assets/chunks/[name]-[hash].js',
        assetFileNames: 'assets/chunks/[name]-[hash].[ext]',
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('node_modules')) {
            if (normalized.includes('exceljs')) return 'vendor-exceljs';
            if (normalized.includes('xlsx')) return 'vendor-xlsx';
            if (normalized.includes('jspdf') || normalized.includes('html2canvas')) return 'vendor-pdf';
            if (normalized.includes('sweetalert2')) return 'vendor-swal';
            return 'vendor-core';
          }
          // Pisahkan aset base64 & modul besar agar ukuran setiap file jauh di bawah batas 2MB upload cPanel
          if (normalized.includes('/utils/examKopDataUri')) return 'app-exam-kop';
          if (normalized.includes('/utils/uthmanicFontDataUri')) return 'app-exam-font';
          if (normalized.includes('/components/ExamQuestionManager') || normalized.includes('/utils/examWordHelper')) {
            return 'app-exam-module';
          }
          if (normalized.includes('/components/AdminDashboard')) return 'app-admin-module';
        }
      }
    }
  }
});
