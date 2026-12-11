// One fresh process: how long `await import(specifier)` takes, from a `node` that has
// loaded nothing else. Prints JSON.
const specifiers = process.argv.slice(2);
const start = performance.now();
for (const specifier of specifiers) await import(specifier);
const end = performance.now();
process.stdout.write(JSON.stringify({ importMs: end - start, uptimeMs: process.uptime() * 1000 }));
