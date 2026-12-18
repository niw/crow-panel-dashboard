# Cloudflare

The same server runs on Cloudflare Workers, with D1 for the database, R2 for the agent's Linux image and the images of
the firmware releases, and a Durable Object for each widget's agent. `web/cloudflare.config.ts` describes the Worker
and its bindings.

## Develop on localhost

```sh
cd web
npm run dev:cf     # Migrates the local D1, then serves on port 5183 on the LAN
npm run build:cf
```

`npm run dev:cf` keeps its data in a local D1 and R2 under `web/.cloudflare/`, apart from the data of `npm run dev`.
Publish firmware to it with `npm run release:firmware`, as to `npm run dev`. To use the agent, build its Linux image,
and upload it to the local R2 bucket once ([Agent](agent.md)):

```sh
agent/linux/build.sh
agent/linux/upload.sh --local
```

## Deploy

1. Create the D1 database, and set `D1_DATABASE_ID` to the ID that it prints:

   ```sh
   cd web
   npx cf d1 create crow-panel-dashboard
   export D1_DATABASE_ID=<database ID>
   ```

2. Apply the migration:

   ```sh
   npx cf d1 migrations apply <database ID>
   ```

3. Create the R2 bucket of the agent's Linux, and upload the image ([Agent](agent.md)):

   ```sh
   npx cf r2 buckets create crow-panel-agent-linux
   ../agent/linux/upload.sh
   ```

4. Create the R2 bucket of the firmware:

   ```sh
   npx cf r2 buckets create crow-panel-firmware
   ```

5. Deploy, with `D1_DATABASE_ID` set:

   ```sh
   npm run deploy:cf
   ```

The Worker is then at `https://crow-panel-dashboard.<your subdomain>.workers.dev`. Publish firmware to it, and give
devices its URL when they are added:

```sh
npm run release:firmware -- --server https://crow-panel-dashboard.<your subdomain>.workers.dev
```

Deploy again with `npm run deploy:cf` after a change, and apply new migrations before it.

Set `WIDGET_DATA_PROXY_ORIGINS` as you deploy to allow origins in the widget data proxy
([Widgets](widgets.md#the-data-proxy)). The deployed Worker allows none without it.

## Cloudflare Access

There are no user accounts. Anyone who can open the web app can change every device and publish or delete firmware,
so put the Worker behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/), such as on
a custom domain, with a policy that lets only you in.

Devices cannot sign in to Access. They fetch only these paths, which need a Bypass policy of their own:

- `/api/device/<device ID>/screen`: The screen, and the pairing code.
- `/api/images/<image ID>/bitmap`: The images that their widgets draw.

`npm run release:firmware -- --access` signs the request in to Access with
[`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/), which opens
the browser to sign in when no one is:

```sh
npm run release:firmware -- --server https://dashboard.example.org --access
```
