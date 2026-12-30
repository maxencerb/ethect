/**
 * Whether a wallet has a newer version than the one the tests run: asked where the tests take the
 * wallet from. The version they run is the one in `results/`, which they write.
 *
 * It imports nothing that has to be installed: the night runs it with Node.js alone.
 */
import { readFileSync } from "node:fs";

/** The latest version of a wallet, as its source writes it. */
type Latest = (get: Get) => Promise<string | undefined>;

/** Asks an address, and gives the text of a good answer. */
export type Get = (url: string) => Promise<string>;

const github =
  (repository: string): Latest =>
  async (get) => {
    const release = await get(`https://api.github.com/repos/${repository}/releases/latest`);
    return (JSON.parse(release) as { readonly tag_name?: string }).tag_name?.replace(/^v/, "");
  };

/** The answer Chrome looks for updates in. The one version that is not of the XML is the wallet's. */
const store =
  (id: string): Latest =>
  async (get) => {
    const query = `response=updatecheck&prodversion=140.0.0.0&acceptformat=crx3&x=id%3D${id}%26uc`;
    const answer = await get(`https://clients2.google.com/service/update2/crx?${query}`);
    return /<updatecheck\b[^>]*\sversion="([^"]*)"/.exec(answer)?.[1];
  };

/** By the name of the files of a wallet, here and in `results/`. */
const wallets: Readonly<Record<string, Latest>> = {
  ambire: github("AmbireTech/extension"),
  metamask: github("MetaMask/metamask-extension"),
  rabby: github("RabbyHub/Rabby"),
  rainbow: store("opfgelmcmbiajamepnmloijbpoleiama"),
};

/** What is written of a wallet comes from outside: a version is numbers and points, or no version. */
const parts = (version: string) =>
  /^\d+(\.\d+){1,3}$/.test(version) ? version.split(".").map(Number) : undefined;

const isNewer = (one: ReadonlyArray<number>, other: ReadonlyArray<number>) => {
  const at = [0, 1, 2, 3].find((index) => (one[index] ?? 0) !== (other[index] ?? 0));
  return at !== undefined && (one[at] ?? 0) > (other[at] ?? 0);
};

const tested = (file: string) =>
  JSON.parse(readFileSync(new URL(`../results/${file}.json`, import.meta.url), "utf8")) as {
    readonly name: string;
    readonly version: string;
  };

/**
 * A line for each wallet with a newer version, and for each that could not be asked: nothing when
 * the tests run the latest of all.
 */
export const news = async (get: Get): Promise<ReadonlyArray<string>> => {
  const lines = await Promise.all(
    Object.entries(wallets).map(async ([file, latest]) => {
      const { name, version } = tested(file);
      const found = await latest(get).catch(() => undefined);
      const [its, ours] = [parts(found ?? ""), parts(version)];
      if (ours === undefined) throw new Error(`results/${file}.json has no version: ${version}`);
      if (its === undefined) return `- **${name}**: its latest version could not be read`;
      return isNewer(its, ours)
        ? `- **${name} ${found}** is out, and the tests run ${version}: raise it in \`packages/wallet-tests/src/extension/wallets/${file}.ts\``
        : undefined;
    }),
  );
  return lines.filter((line) => line !== undefined);
};
