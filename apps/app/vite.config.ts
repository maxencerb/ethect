import { cloudflare } from "@cloudflare/vite-plugin";
import { plugin as server } from "effect/ui/html/HtmlServerVite";
import { defineConfig } from "vite-plus";
import { standIns } from "@ethect/examples-devnet/stand-ins/vite";
import { devnet } from "@ethect/examples-devnet/vite";

export default defineConfig(({ mode }) => ({
  plugins: [
    server({ entry: "/src/server.ts" }),
    // A build is a Worker. `vp dev` and the tests run the same server in Node, on two local chains.
    mode === "production"
      ? cloudflare({ viteEnvironment: { name: "worker" } })
      : [devnet({ beside: 31_338 }), standIns()],
  ],
  html: { cspNonce: "%nonce%" },
  // The first ones with `light-dark()`. For older ones a build writes it as variables that nobody sets.
  build: { cssTarget: ["chrome123", "firefox120", "safari17.5"] },
  // The components of @ethect/ui are drawn by the same copy of effect as the page.
  ssr: { noExternal: ["effect", "@ethect/core", "@ethect/ui", "@ethect/walletconnect"] },
  // A build of the packages writes hundreds of files, and each would reload the server. Start it again.
  server: { watch: { ignored: ["**/packages/*/dist/**"] } },
  test: {
    testTimeout: 240_000,
    hookTimeout: 60_000,
    maxConcurrency: 4,
    // a test that asks another machine fails
    setupFiles: "../../packages/core/test/harness/offline.ts",
  },
}));
