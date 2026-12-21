import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error Shared zero-dependency ESM handler used by both dev and Docker production server
import { handleApiRequest } from './server/marketApi.mjs';

function marketApiPlugin(): Plugin {
  return {
    name: 'market-api-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleApiRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), marketApiPlugin()],
  server: {
    port: 5173,
    host: '127.0.0.1',
  },
});
