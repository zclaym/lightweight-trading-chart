import { defineConfig, type Plugin } from 'vite';
// @ts-ignore – plain JS module shared with the Express server
import { handleApi } from './server/yahoo.js';

/** Serves /api/* inside the Vite dev server, so `npm run dev` is all you need. */
function yahooApi(): Plugin {
  return {
    name: 'yahoo-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        const url = new URL(req.url, 'http://localhost');
        const { status, body } = await handleApi(url.pathname, url.searchParams);
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      });
    },
  };
}

export default defineConfig({
  plugins: [yahooApi()],
});
