// The same with viem: a public client over `custom(provider)`, then `getBalance`.
const start = performance.now();
const { createPublicClient, custom } = await import("viem");
const { mainnet } = await import("viem/chains");
const { provider, ACCOUNT } = await import("./provider.mjs");
const imported = performance.now();
const client = createPublicClient({ chain: mainnet, transport: custom(provider) });
const balance = await client.getBalance({ address: ACCOUNT });
const end = performance.now();
if (balance !== 10n ** 18n) throw new Error(`unexpected ${balance}`);
process.stdout.write(
  JSON.stringify({
    importMs: imported - start,
    firstMs: end - imported,
    totalMs: end - start,
    uptimeMs: process.uptime() * 1000,
  }),
);
