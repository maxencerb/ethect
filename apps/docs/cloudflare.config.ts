// Cloudflare Workers static-assets deployment for the ethect docs site.
// Deploy: `bun run deploy` in this folder (= astro build && cf deploy dist).
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "ethect",
    compatibilityDate: "2026-12-01",
    // No entrypoint: the Worker only serves the prerendered `dist` folder, which `cf deploy dist`
    // uploads. Unknown paths get `dist/404.html` (src/pages/404.astro).
    assets: { notFoundHandling: "404-page" },
    // The custom domain is the one of the site URL in `site.mjs`. The `ethect.dev` zone must be on
    // the same Cloudflare account: a deploy then creates the DNS record and the certificate, and
    // fails if another record already holds that hostname.
    domains: ["ethect.dev"],
    // Production serves only the custom domain (no workers.dev route). Preview URLs
    // (`<version>-ethect.<subdomain>.workers.dev`, printed for non-production branches) must be
    // opted in explicitly: they default to `workersDev`.
    workersDev: false,
    previewUrls: true,
  },
});
