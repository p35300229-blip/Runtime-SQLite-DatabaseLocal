# Public site

Live site: AEGIS-SWARM emergency supply coordination dashboard.

- Production: https://aegis-swarm-00y1e3.freebuff.site
- Preview: https://aegis-swarm-00y1e3-preview.freebuff.site

- Sites siteId: `7d3f2a54-9c1b-4e8a-b6d2-3f5a1c8e94b7`
- Deploy manifest: `sites.manifest.json` (assets in `public/`, worker in `worker/`)
- The public build runs the engine in the page (`static/sim.js`), so no server is needed.
  Each visitor gets their own simulation instance.
- The local build (`dotnet run`, port 5099) still uses the C# engine and its API.

## Rebuild and deploy

```bash
bash build-public.sh
```

Then deploy `sites.manifest.json` to the site above.
