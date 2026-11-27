// Optional: Vercel serverless function (deploy the repo to Vercel and /api/search just works).
import { handleApi } from '../server/yahoo.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const { status, body } = await handleApi('/api/search', url.searchParams);
  res.status(status).json(body);
}
