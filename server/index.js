// Production server: serves the built frontend (dist/) and the /api/* Yahoo proxy.
//   npm run build && npm start   ->  http://localhost:3000
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './yahoo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.get(['/api/chart', '/api/search'], async (req, res) => {
  const url = new URL(req.originalUrl, 'http://localhost');
  const { status, body } = await handleApi(url.pathname, url.searchParams);
  res.status(status).json(body);
});

const dist = path.resolve(__dirname, '..', 'dist');
app.use(express.static(dist));
app.get('/{*splat}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(PORT, () => console.log(`Chart app running on http://localhost:${PORT}`));
