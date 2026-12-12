// Cloudflare Worker entry: /api/* goes to the API, everything else is the static site in site/.
// Bindings and variables are in wrangler.jsonc; secrets (ANTHROPIC_API_KEY, ADMIN_TOKEN) are set in the dashboard.
import { onRequest } from './functions/api/[[path]].js';
export { OrderDesk } from './orderDesk.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return onRequest({ request, env, waitUntil: p => ctx.waitUntil(p) });
    }
    return env.ASSETS.fetch(request);
  },
};
