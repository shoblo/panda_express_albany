# 四川小吃 Panda Noodle Express — online menu + AI ordering helper

Mobile-first menu and pickup-ordering site for Panda Noodle Express (North Shore, Auckland), with a hold-to-talk AI helper that recommends dishes and puts them in the cart.

| Path | What it is |
|---|---|
| `site/index.html` | The whole web page: menu, six interface languages (中文, English, 한국어, हिन्दी, Māori, Samoa), cart, pickup checkout, AI helper |
| `site/staff.html` | Front desk screen: live pickup orders with chime and voice alert, status buttons, daily numbers and totals |
| `site/bg.jpg` | Bamboo-and-panda background |
| `orderDesk.js`, `lib/orders.js` | Order book in a SQLite Durable Object: daily order numbers (reset at midnight Auckland time), order checks against the menu, status flow |
| `worker.js`, `wrangler.jsonc` | Cloudflare Worker entry and config (static site from `site/`, `/api/*` to the API; KV, Workers AI and plain variables) |
| `functions/api/[[path]].js` | API router: `/api/health`, `/api/menu`, `/api/stt`, `/api/chat`, `/api/refresh`, `/api/logs` |
| `lib/` | Backend code: reads the menu Google Sheet, checks it, builds the AI prompt, runs Claude with tools and validates every tool call |
| `tests/` | `menu.test.mjs`, `api.test.mjs` (Node only), `ui.test.mjs` (browser), `dev-server.mjs` (local preview without any keys) |
| `DEPLOY.md` | Step-by-step setup on Cloudflare (中文) |

## How it works

- **Menu data** comes from the owner's Google Sheet (菜单知识库). The backend reads it every 10 minutes, checks it and keeps the last good version in Cloudflare KV. A typo in one row hides that dish or uses a safe default and is reported on `/api/refresh`; a sheet-wide problem (renamed column, most rows deleted) keeps the previous menu. If the backend can't be reached, the page falls back to the menu built into `index.html`.
- **Voice**: the customer holds the button and speaks (like WeChat); slide up to cancel; 15 s max. The page records 16 kHz mono WAV and sends it to `/api/stt` (Cloudflare Workers AI, Whisper). Recordings are not stored.
- **AI**: `/api/chat` sends the menu (prompt-cached), the cart and the question to Claude Haiku 5.5. Claude can only act through tools (`show_dishes`, `add_to_cart`, `update_cart`, `get_dish_details`, `ask_staff`), and the server checks every id, size, option and stock status. Dish names and prices on the cards always come from the menu data, never from the AI's text. Allergens are only stated as absent when the sheet says 不含; otherwise the customer is told to ask staff.
- **Logs**: each turn (question, answer, cards, token use; no names or phone numbers) is kept in KV for `LOG_DAYS` days (default 7). Read them at `/api/logs?token=ADMIN_TOKEN&day=YYYY-MM-DD`.

## Run locally

```
node tests/menu.test.mjs
node tests/api.test.mjs
node tests/dev-server.mjs          # http://localhost:8788 with a scripted stand-in for Claude
node tests/orders.test.mjs
node tests/ui.test.mjs             # needs Playwright + Chrome, dev server running
node tests/orders.ui.test.mjs      # customer order → front desk (password 1234 on the dev server)
```

## Status

Pickup orders go to the front desk screen (`/staff.html`); customers pay at the counter. Planned next: Stripe payments, Uber Direct delivery. The Māori and Samoan translations need review by native speakers.
