/**
 * The clients that run EIP-8141, each alone on a chain of its own that mines what it is sent.
 * An image is pinned by its digest: what runs here is what ran when the tests were written.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { accounts } from "../crypto/keys.ts";

/** The text the images follow: the first test network of the fork that is to hold frames. */
const TAG = "hegota-devnet-1";

/** How each is started, and whether it reads its first block from a file. */
export const clients = {
  geth: {
    digest: "sha256:db74f364ceace68e70ebc2107429dfaa18bbd8efb3696dcbc21c8d87cb649be1",
    genesis: false,
    args: "--dev --http --http.addr 0.0.0.0 --http.api eth,net,web3,debug --nodiscover --ipcdisable",
  },
  reth: {
    digest: "sha256:891eee34b310dc264014442f8b71075f53c5d8e248d6b1e8c757acc0edaad180",
    genesis: true,
    args: "node --dev --chain /genesis/genesis.json --http --http.addr 0.0.0.0 --http.api eth,net,web3",
  },
  ethrex: {
    digest: "sha256:578f3c659f6a26bc6a249a3e09c73d40792412e2730ab38abd6dc53c6d35040d",
    genesis: true,
    args: "--dev --network /genesis/genesis.json --http.addr 0.0.0.0 --datadir memory",
  },
} as const;

export type Name = keyof typeof clients;
export const names = Object.keys(clients) as ReadonlyArray<Name>;

const image = (name: Name) => `ethpandaops/${name}@${clients[name].digest}`;

/** What says that a container is of these tests. A run that was killed leaves some behind. */
const LABEL = "dev.ethect.test=frames";

const run = promisify(execFile);
/** A command of Docker, stopped after two minutes: an engine that hangs is an error. */
const docker = async (args: ReadonlyArray<string>, timeout = 120_000) => {
  const { stdout } = await run("docker", args, { timeout, maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
};

/** The accounts of the tests: one sends frame transactions, the other deploys what they call. */
const funded = accounts.slice(0, 2).map(({ address }) => address);
const FUNDS = `0x${(10n ** 24n).toString(16)}`;

/** The first block of geth's own test chain, with ether for the accounts of the tests. */
const genesis = async () => {
  const written = await docker(["run", "--rm", image("geth"), "--dev", "dumpgenesis"]);
  const parsed = JSON.parse(written);
  for (const address of funded) parsed.alloc[address.slice(2)] = { balance: FUNDS };
  return JSON.stringify(parsed);
};

const ask = async (url: string, method: string, params: ReadonlyArray<unknown> = []) => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const { result } = (await response.json()) as { readonly result?: any };
  if (result === undefined) throw new Error(`${url} does not serve ${method}`);
  return result;
};

/** Asks until the answer is one to go on with, for a minute. */
const until = async (asked: () => Promise<unknown>, otherwise: () => Promise<string>) => {
  const last = Date.now() + 60_000;
  while (!(await asked().catch(() => false))) {
    if (Date.now() > last) throw new Error(await otherwise());
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
};

/** Ether from the account geth unlocks on a chain of its own. */
const fund = async (url: string) => {
  const [from] = await ask(url, "eth_accounts");
  for (const to of funded) {
    await ask(url, "eth_sendTransaction", [{ from, to, value: `0x${(10n ** 21n).toString(16)}` }]);
  }
};

export interface Running {
  readonly urls: Record<Name, string>;
  readonly stop: () => Promise<void>;
}

/** Removes the containers of a run that was killed. One that is an hour old is of no other run. */
const sweep = async () => {
  const listed = await docker(["ps", "--all", "--quiet", "--filter", `label=${LABEL}`]);
  for (const id of listed.split("\n").filter(Boolean)) {
    const created = Date.parse(await docker(["inspect", "--format", "{{.Created}}", id]));
    if (Date.now() - created > 3_600_000) await docker(["rm", "--force", id]);
  }
};

/** Starts every client, and returns once each answers. */
export const start = async (): Promise<Running> => {
  // a container of another run may be gone by the time it is looked at
  await sweep().catch(() => undefined);
  for (const name of names) {
    await docker(["pull", "--quiet", image(name)], 600_000).catch((error: Error) => {
      throw new Error(`Docker gives no ${name} of ${TAG}: ${error.message}`);
    });
  }
  const folder = await mkdtemp(join(tmpdir(), "frames-"));
  await writeFile(join(folder, "genesis.json"), await genesis());
  const containers: Array<string> = [];
  const stop = async () => {
    if (containers.length > 0) await docker(["rm", "--force", ...containers]);
    await rm(folder, { recursive: true, force: true });
  };
  try {
    const started = await Promise.allSettled(
      names.map(async (name) => {
        const { args, genesis } = clients[name];
        const mount = genesis ? ["--volume", `${folder}:/genesis:ro`] : [];
        const publish = ["--detach", "--rm", "--label", LABEL, "--publish", "127.0.0.1::8545"];
        const id = await docker(["run", ...publish, ...mount, image(name), ...args.split(" ")]);
        containers.push(id);
        const url = `http://${(await docker(["port", id, "8545/tcp"])).split("\n")[0]}`;
        const silent = async () =>
          `${name} does not answer:\n${await docker(["logs", "--tail", "20", id])}`;
        await until(() => ask(url, "eth_chainId"), silent);
        if (!genesis) await fund(url);
        const balance = () => ask(url, "eth_getBalance", [funded.at(-1), "latest"]);
        await until(async () => BigInt(await balance()) > 0n, silent);
        return [name, url] as const;
      }),
    );
    const urls = started.map((each) => {
      if (each.status === "rejected") throw each.reason;
      return each.value;
    });
    return { urls: Object.fromEntries(urls) as Record<Name, string>, stop };
  } catch (error) {
    await stop();
    throw error;
  }
};
