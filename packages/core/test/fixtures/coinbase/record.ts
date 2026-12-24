/**
 * Records what `@base-org/account` and its popup say to each other: `transcript.json`.
 *
 * The SDK is not a dependency, since it brings 113 packages. To record again, install it in a
 * folder of its own, and give that folder:
 *
 *   npm install --ignore-scripts @base-org/account@2.6.0
 *   vp node test/fixtures/coinbase/record.ts <that folder>
 *
 * The page is a fake `window`. The popup is written below from what the SDK reads, with the
 * cryptography of the platform and nothing of this package, so that the tests compare two
 * programs that share no code. No request leaves the process: `fetch` is a fake too.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const folder = process.argv[2];
if (folder === undefined) throw new Error("Give the folder the SDK is installed in");
const sdk = join(resolve(folder), "node_modules/@base-org/account");
const { version } = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8")) as {
  version: string;
};

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const OTHER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const PAGE = "https://example.com/swap?ref=marker#marker";
const NODES = { 8453: "https://nodes.example.com/8453", 1: "https://nodes.example.com/1" };
const CAPABILITIES = {
  "0x2105": { atomic: { status: "supported" }, paymasterService: { supported: true } },
  "0x1": { atomic: { status: "supported" } },
};

// --- what is written ---------------------------------------------------------------------

type Entry = Readonly<Record<string, unknown>>;
const entries: Array<Entry> = [];

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

/** A message as JSON: its bytes in hex, its dates as text, each under a name that says so. */
const written = (value: unknown): unknown => {
  if (value instanceof Uint8Array) return { $bytes: hex(value) };
  if (value instanceof ArrayBuffer) return { $buffer: hex(new Uint8Array(value)) };
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map(written);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) =>
      field === undefined ? [] : [[key, written(field)]],
    ),
  );
};
const note = (entry: Entry) => entries.push(written(entry) as Entry);

// --- the wallet --------------------------------------------------------------------------

const CURVE = { name: "ECDH", namedCurve: "P-256" };
const { subtle } = crypto;
const pair = await subtle.generateKey(CURVE, true, ["deriveKey"]);
const wallet = {
  private: hex(new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey))),
  public: hex(new Uint8Array(await subtle.exportKey("spki", pair.publicKey))),
};

const shared = async (sender: string) =>
  subtle.deriveKey(
    {
      name: "ECDH",
      public: await subtle.importKey("spki", Buffer.from(sender, "hex"), CURVE, false, []),
    },
    pair.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );

/** What the person and the wallet answer to each request, in order. */
const answers: Array<{ value: unknown } | { error: unknown } | { failure: unknown } | "close"> = [];

/** The messages of the page, to the popup that is open. */
const receive = async (message: any, tell: (message: unknown) => void, leave: () => void) => {
  if (message.data !== undefined) return note({ page: message });
  const { encrypted } = message.content;
  const secret = await shared(message.sender);
  const sealed =
    encrypted === undefined
      ? undefined
      : JSON.parse(
          new TextDecoder().decode(
            await subtle.decrypt(
              { name: "AES-GCM", iv: encrypted.iv },
              secret,
              encrypted.cipherText,
            ),
          ),
        );
  note({ page: message, ...(sealed === undefined ? {} : { sealed }) });
  const result = sealed === undefined ? { value: null } : answers.shift()!;
  if (result === "close") return leave();
  const envelope = {
    id: crypto.randomUUID(),
    requestId: message.id,
    sender: wallet.public,
    timestamp: new Date(),
  };
  if ("failure" in result) {
    const answer = { ...envelope, content: result };
    note({ popup: answer });
    tell(answer);
    return leave();
  }
  const opened = { result, data: { chains: NODES, capabilities: CAPABILITIES } };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherText = await subtle.encrypt(
    { name: "AES-GCM", iv },
    secret,
    new TextEncoder().encode(JSON.stringify(opened)),
  );
  const answer = { ...envelope, content: { encrypted: { iv, cipherText } } };
  note({ popup: answer, sealed: opened });
  tell(answer);
  // The page has another request to make in this popup after the handshake.
  if (sealed !== undefined) leave();
};

// --- the browser -------------------------------------------------------------------------

const url = new URL(PAGE);
const storage = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
};

class Page extends EventTarget {
  readonly location = url;
  readonly localStorage = localStorage;
  readonly innerWidth = 1280;
  readonly innerHeight = 800;
  readonly screenX = 10;
  readonly screenY = 20;
  readonly open = (opened: URL, name: string, features: string) => {
    note({ open: { url: String(opened), name, features } });
    const popup = {
      closed: false,
      focus: () => {},
      close: () => void (popup.closed = true),
      postMessage: (message: unknown, origin: string) => {
        if (origin !== opened.origin) throw new Error(`Posted to ${origin}`);
        void receive(structuredClone(message), tell, leave);
      },
    };
    const tell = (message: unknown) =>
      void setTimeout(() =>
        this.dispatchEvent(
          new MessageEvent("message", { data: structuredClone(message), origin: opened.origin }),
        ),
      );
    const leave = () => {
      const unload = { event: "PopupUnload" };
      note({ popup: unload });
      tell(unload);
    };
    const loaded = { event: "PopupLoaded", id: crypto.randomUUID() };
    note({ popup: loaded });
    tell(loaded);
    return popup;
  };
}

const page = new Page();
Object.assign(globalThis, {
  window: page,
  location: url,
  localStorage,
  fetch: async (asked: string, init: { method: string; body?: string }) => {
    if (init.method === "HEAD") return new Response(null);
    const body = JSON.parse(init.body!) as { id: unknown };
    note({ node: { url: asked, body } });
    const result = { version: "2.0.0", id: "0xba7c", chainId: "0x2105", atomic: true, status: 100 };
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  },
});

// --- the conversation --------------------------------------------------------------------

const { createBaseAccountSDK } = await import(pathToFileURL(join(sdk, "dist/index.js")).href);
const provider = createBaseAccountSDK({
  appName: "Test dapp",
  appLogoUrl: "https://example.com/icon.png",
  appChainIds: [8453, 1],
  preference: { telemetry: false },
}).getProvider();
for (const event of ["accountsChanged", "chainChanged"]) {
  provider.on(event, (payload: unknown) => note({ event, payload }));
}

let keys: unknown;
const ask = async (
  request: { readonly method: string; readonly params?: unknown },
  answer?: (typeof answers)[number],
) => {
  note({ app: request });
  if (answer !== undefined) answers.push(answer);
  const settled = await provider.request(request).then(
    (value: unknown) => ({ value }),
    ({ code, message }: { code: number; message: string }) => ({ error: { code, message } }),
  );
  note({ answered: settled });
  // the popup is gone before the next request, as it is for a person
  await new Promise((done) => setTimeout(done, 20));
  const { ownPrivateKey, ownPublicKey } = JSON.parse(storage.get("base-acc-sdk.store")!).state.keys;
  keys ??= { private: ownPrivateKey, public: ownPublicKey };
};

const typedData = {
  domain: { name: "Test dapp", chainId: 8453 },
  types: { EIP712Domain: [], Mail: [{ name: "contents", type: "string" }] },
  primaryType: "Mail",
  message: { contents: "hello" },
};
const calls = [
  { to: OTHER, value: "0x1", data: "0x" },
  { to: OTHER, value: "0x2", data: "0x1234" },
];
const batch = { version: "2.0.0", from: ACCOUNT, chainId: "0x2105", atomicRequired: true, calls };
const sign = { method: "personal_sign", params: ["0x68656c6c6f", ACCOUNT] };

await ask(
  { method: "eth_requestAccounts" },
  { value: { accounts: [{ address: ACCOUNT, capabilities: {} }] } },
);
await ask({ method: "eth_accounts" });
await ask({ method: "eth_chainId" });
await ask(sign, { value: `0x${"5a".repeat(65)}` });
await ask(
  { method: "eth_signTypedData_v4", params: [ACCOUNT, JSON.stringify(typedData)] },
  { value: `0x${"5b".repeat(65)}` },
);
await ask(
  {
    method: "eth_sendTransaction",
    params: [{ from: ACCOUNT, to: OTHER, value: "0x1", data: "0x" }],
  },
  { value: `0x${"7e".repeat(32)}` },
);
await ask({ method: "wallet_sendCalls", params: [batch] }, { value: { id: "0xba7c" } });
await ask({ method: "wallet_getCallsStatus", params: ["0xba7c"] });
await ask({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1" }] });
await ask(sign, { error: { code: 4001, message: "User rejected the request" } });
await ask(sign, "close");
await ask({ method: "eth_sign", params: [ACCOUNT, "0x68656c6c6f"] });
await ask(sign, { failure: { code: 4100, message: "The key of this app is not known" } });
await ask({ method: "eth_accounts" });

writeFileSync(
  fileURLToPath(new URL("transcript.json", import.meta.url)),
  `${JSON.stringify(
    {
      about: [
        `@base-org/account ${version}, its telemetry off, and a popup written for the recording: see record.ts.`,
        "app: what the app asks the provider. answered: what it gets. event: what the provider emits.",
        "open: window.open. page and popup: what each side posts, with what was sealed in it beside it.",
        "node: a POST to a node. $bytes, $buffer and $date are a Uint8Array, an ArrayBuffer and a Date.",
        "The keys were made for this recording, and hold nothing. The signatures and hashes are made up.",
      ],
      keys: { page: keys, wallet },
      entries,
    },
    null,
    1,
  )}\n`,
);
process.exit(0);
