import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, Plugin } from 'vite';

const MIME_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
};

function copyDirRecursive(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) {
    return;
  }
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Serves files from `<root>/assets` under `/assets/` during dev (returning 404
 * for missing files instead of SPA HTML fallback) and copies them into `dist/assets/`.
 */
function serveProjectAssets(): Plugin {
  const assetsRoot = path.resolve(__dirname, 'assets');

  return {
    name: 'serve-project-assets',
    configureServer(server) {
      server.middlewares.use('/assets', (req, res, next) => {
        const cleanUrl = (req.url ?? '/').split('?')[0];
        const relPath = cleanUrl.replace(/^\/+/, '');
        const fullPath = path.resolve(assetsRoot, relPath);

        // Prevent path traversal outside assets/
        if (!fullPath.startsWith(assetsRoot)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
          res.statusCode = 404;
          res.end('Not Found');
          return;
        }

        const ext = path.extname(fullPath).toLowerCase();
        res.setHeader(
          'Content-Type',
          MIME_TYPES[ext] ?? 'application/octet-stream'
        );
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    closeBundle() {
      copyDirRecursive(assetsRoot, path.resolve(__dirname, 'dist/assets'));
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [serveProjectAssets()],
  server: {
    port: 5173,
    open: false
  }
});
