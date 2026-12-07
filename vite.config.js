import { defineConfig } from 'vite'
import tailwindcss from "@tailwindcss/vite"
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import basicSsl from '@vitejs/plugin-basic-ssl'

// HTTPS ist Default, damit die Kamera (Barcode-Scanner) und die PWA-Installation
// auch beim Testen vom Handy über das LAN funktionieren. `npm run dev:http`
// (= `vite --mode http`) schaltet es ab — nötig für automatisierte
// Browser-Checks, die das selbstsignierte Zertifikat nicht akzeptieren. Auf
// localhost ist auch HTTP ein Secure Context, die Kamera funktioniert dort also
// weiterhin. Ein Mode statt einer Umgebungsvariablen, weil `VAR=1 cmd` unter
// Windows (cmd.exe, in dem npm Skripte ausführt) nicht funktioniert.
// `NO_HTTPS=1` wird weiterhin akzeptiert.

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const useHttps = mode !== 'http' && process.env.NO_HTTPS !== '1'

  return {
    plugins: [tailwindcss(), vue(), ...(useHttps ? [basicSsl()] : []), VitePWA({
        registerType: 'autoUpdate', // Updates werden sofort geladen
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'masked-icon.svg'],
        manifest: {
          name: 'Mein Magaziner',
          short_name: 'Magaziner',
          description: 'Vorräte, Einkaufslisten, Aufgaben und Finanzen für deinen Haushalt.',
          lang: 'de',
          theme_color: '#f6f5f1', // Farbe der Statusleiste (oben am Handy)
          background_color: '#f6f5f1', // Hintergrundfarbe beim Starten
          display: 'standalone', // Versteckt die Browser-Adressleiste!
          icons: [
            {
              src: 'pwa-192x192.png', // Muss exakt so heißen wie im public Ordner
              sizes: '192x192',
              type: 'image/png'
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png'
            },
            // Optional: Maskable Icon für Android (nutzt das gleiche Bild)
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable'
            }
          ]
        },
        workbox: {
          // Chunks are split per route now; precache them all for offline starts.
          globPatterns: ['**/*.{js,css,html,woff2,png,ico,svg}'],
          // `push` + `notificationclick` handlers (Web-Push, see public/push-sw.js).
          importScripts: ['push-sw.js'],
        },
      })],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            vue: ['vue', 'vue-router'],
            supabase: ['@supabase/supabase-js'],
            charts: ['chart.js', 'vue-chartjs'],
          },
        },
      },
    },
  }
})
