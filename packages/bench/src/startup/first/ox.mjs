// The same with ox: `Provider.from`, then the raw request and the quantity read.
const start = performance.now();
const { Hex, Provider } = await import("ox");
const { provider, ACCOUNT } = await import("./provider.mjs");
const imported = performance.now();
const balance = Hex.toBigInt(
  await Provider.from(provider).request({ method: "eth_getBalance", params: [ACCOUNT, "latest"] }),
);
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
