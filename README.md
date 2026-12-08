# 四川小吃 Panda Noodle Express — online menu

Mobile-first menu and pickup-ordering page for Panda Noodle Express (North Shore, Auckland).

- `index.html` — the whole site: menu data, six interface languages (中文, English, 한국어, हिन्दी, Māori, Samoa), cart, pickup checkout and a demo AI order helper.
- `bg.jpg` — bamboo-and-panda background behind the menu.

It is a static page: open `index.html` in a browser, or host the folder on any static host (GitHub Pages, Cloudflare Pages, Netlify).

## Status

Demo version. Orders are not sent to the restaurant yet, and the AI helper uses local rules (English and Chinese only). Shop hours, address, phone and dish photos are still to come. The Māori and Samoan translations need review by native speakers.

## Editing the menu

Dishes live in the `MENU` array near the top of the script in `index.html`. Each dish is `[Chinese name, English name, chilli-marked (1/0), price or {S, M, L} prices, options]`. Translated dish names for 한국어 / हिन्दी / Māori / Samoa are in `DN`, in the same order as `MENU`.
