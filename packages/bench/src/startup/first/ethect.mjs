// From a fresh process: import, then the layer built and one `eth_getBalance` answered by a
// provider in memory. Prints JSON.
const start = performance.now();
const { Effect } = await import("effect");
const { Address, Transport } = await import("@ethect/core");
const { mainnet } = await import("@ethect/core/chains");
const { Eth } = await import("@ethect/core/rpc");
const { provider, ACCOUNT } = await import("./provider.mjs");
const imported = performance.now();
const balance = await Eth.getBalance(Address.makeUnsafe(ACCOUNT), "latest").pipe(
  Effect.provide(Transport.layer(mainnet.pipe(Transport.eip1193(provider)))),
  Effect.runPromise,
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
