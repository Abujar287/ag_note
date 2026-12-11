import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function githubReleaseProxyPlugin(): Plugin {
  return {
    name: 'github-release-proxy',
    configureServer(server) {
      server.middlewares.use('/api/github-release', async (req, res) => {
        try {
          const urlObj = new URL(req.url || '/', 'http://localhost');
          const repo = urlObj.searchParams.get('repo') || 'Abujar287/ag_note';
          if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Invalid repo' }));
            return;
          }

          const latestRes = await fetch(`https://github.com/${repo}/releases/latest`, {
            redirect: 'manual',
            headers: { 'User-Agent': 'Notedpad-Web' },
          });

          let tagName = '';
          const loc = latestRes.headers.get('location') || '';
          if (loc.includes('/releases/tag/')) {
            tagName = loc.split('/releases/tag/')[1].split(/[?#]/)[0].trim();
          } else if (latestRes.status === 404) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ releaseMissing: true }));
            return;
          }

          if (!tagName) {
            const atomRes = await fetch(`https://github.com/${repo}/releases.atom`, {
              headers: { 'User-Agent': 'Notedpad-Web' },
            });
            if (atomRes.ok) {
              const xml = await atomRes.text();
              const m = xml.match(/\/releases\/tag\/([^"'<\s]+)/);
              if (m) tagName = m[1].trim();
            }
          }

          if (!tagName) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ releaseMissing: true }));
            return;
          }

          const assetsRes = await fetch(
            `https://github.com/${repo}/releases/expanded_assets/${tagName}`,
            { headers: { 'User-Agent': 'Notedpad-Web' } }
          );
          let apkUrl = '';
          let apkSize = 0;
          if (assetsRes.ok) {
            const html = await assetsRes.text();
            const linkMatch = html.match(/href=["']([^"']*\.apk)["']/i);
            if (linkMatch) {
              const rawHref = linkMatch[1];
              apkUrl = rawHref.startsWith('http') ? rawHref : `https://github.com${rawHref}`;
              const tail = html.slice(linkMatch.index || 0, (linkMatch.index || 0) + 8000);
              const sizeMatch = tail.match(/([0-9]+(?:\.[0-9]+)?)\s*(MB|KB|GB|Bytes|B)\b/i);
              if (sizeMatch) {
                const num = parseFloat(sizeMatch[1]) || 0;
                const unit = sizeMatch[2].toUpperCase();
                apkSize =
                  unit === 'GB'
                    ? Math.round(num * 1024 * 1024 * 1024)
                    : unit === 'MB'
                    ? Math.round(num * 1024 * 1024)
                    : unit === 'KB'
                    ? Math.round(num * 1024)
                    : Math.round(num);
              }
            }
          }

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              ok: true,
              tagName,
              apkUrl,
              apkSize,
              apkMissing: !apkUrl,
            })
          );
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Proxy failed' }));
        }
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      githubReleaseProxyPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'app-logo.png'],
        manifest: {
          id: '/',
          name: 'Notedpad',
          short_name: 'Notedpad',
          description: 'Notedpad - AG Notepad. একটি আধুনিক ও দ্রুত বাংলা নোটপ্যাড অ্যাপ।',
          theme_color: '#14241D',
          background_color: '#14241D',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: 'index.html',
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
    ],
    build: {
      minify: true,
      cssMinify: true,
      sourcemap: false,
      target: 'es2020',
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'react';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'icons';
            }
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
