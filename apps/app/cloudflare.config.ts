import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "ethect-app",
    entrypoint: "./src/worker.ts",
    compatibilityDate: "2026-12-01",
    // The page is made for each visit. `index.html` is only what the server fills.
    assets: { runWorkerFirst: ["/"] },
    // A deploy makes the DNS record and the certificate, as for `ethect.dev`.
    domains: ["connect.ethect.dev"],
    workersDev: false,
    previewUrls: true,
    // Nothing is kept of a visit: its cookie has the account of the visitor.
    observability: { enabled: false },
  },
});
