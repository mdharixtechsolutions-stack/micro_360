<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Micro360 Microfinance ERP

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/024b7f94-94fa-4314-86b2-751cba129ecb

## Run locally

Prerequisites: Node.js and a reachable MySQL or MariaDB server.

1. Copy `.env.example` to `.env` and set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` for your database.
2. Install dependencies with `npm install`.
3. Start the web app and API with `npm run dev`.

The app connects to `micro_360` by default. On startup it creates missing workflow tables and adds missing columns without dropping tables. It initializes system roles, permissions, ledgers, and app settings; it does not add sample branches, customers, loans, or payments. Configure the first administrator in the app before entering operational data.
