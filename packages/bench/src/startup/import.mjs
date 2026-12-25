// A fresh process that has loaded nothing else: how long the thread works for `await import`, in
// milliseconds.
const worked = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1_000;
};
const start = worked();
for (const specifier of process.argv.slice(2)) await import(specifier);
process.stdout.write(String(Math.round((worked() - start) * 10) / 10));
