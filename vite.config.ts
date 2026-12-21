import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error Shared zero-dependency ESM handler used by both dev and Docker production server
import { ensureStrategyDaemonStarted, handleApiRequest } from './server/marketApi.mjs';

function marketApiPlugin(): Plugin {
  return {
    name: 'market-api-middleware',
    configureServer(server) {
      ensureStrategyDaemonStarted();
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleApiRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const [k, v] of Object.entries(env)) {
    if (process.env[k] === undefined) {
      process.env[k] = v;
    }
  }

  return {
    plugins: [react(), marketApiPlugin()],
    server: {
      port: 5173,
      host: '127.0.0.1',
    },
  };
});
