/**
 * A node that answers from memory, with no latency: the same answers for
 * ethect and viem, as an EIP-1193 provider (`request({ method, params })`) and
 * as a `fetch` that serves JSON-RPC over HTTP (single calls and batches).
 *
 * Answers are the saved mainnet fixtures. `eth_call` answers any call with one
 * word (1e18), and a call to Multicall3's `aggregate3` with that word for each
 * call it carries. The HTTP `fetch` pre-serializes each answer once, so what is
 * measured is the client's JSON work, not the mock's. `counts` records what
 * each library sends.
 */
import { decodeFunctionData, encodeFunctionResult, keccak256, multicall3Abi } from "viem";
import { wire } from "../../fixtures/index.ts";

export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
export const WORD = `0x${(10n ** 18n).toString(16).padStart(64, "0")}`;
export const BALANCE = "0x1bc16d674ec80000"; // 2 ether

const block = wire.block();
const receipt = wire.receipt();
const transaction = wire.transaction();
/** The 5,000 logs `eth_getLogs` answers with. */
export const LOGS = wire.logs();
const blockHashes = { ...block, transactions: block.transactions.map((tx: any) => tx.hash) };

export const fixtures = { block, blockHashes, receipt, transaction, logs: LOGS };

const aggregates = new Map<string, string>();
/** The answer of `aggregate3`: one successful word per call, kept by calldata. */
const aggregate = (data: string): string => {
  let answer = aggregates.get(data);
  if (answer === undefined) {
    const { args } = decodeFunctionData({ abi: multicall3Abi, data: data as `0x${string}` });
    const calls = args[0] as ReadonlyArray<unknown>;
    answer = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: calls.map(() => ({ success: true, returnData: WORD })),
    } as never);
    aggregates.set(data, answer);
  }
  return answer;
};

/** How many transactions the account sent: each is mined as it arrives. */
let sent = 5;

/** What `method` is answered with. Unknown methods are a JSON-RPC error. */
export const answer = (method: string, params: ReadonlyArray<any>): unknown => {
  switch (method) {
    case "eth_chainId":
      return "0x1";
    case "eth_blockNumber":
      return block.number;
    case "eth_getBalance":
      return BALANCE;
    case "eth_getTransactionCount":
      return `0x${sent.toString(16)}`;
    case "eth_gasPrice":
      return "0x3b9aca00";
    case "eth_maxPriorityFeePerGas":
      return "0x3b9aca00";
    case "eth_estimateGas":
      return "0x5208";
    case "eth_getBlockByNumber":
    case "eth_getBlockByHash":
      return params[1] === true ? block : blockHashes;
    case "eth_call": {
      const { to, data } = params[0];
      return String(to).toLowerCase() === MULTICALL3 && data.startsWith("0x82ad56cb")
        ? aggregate(data)
        : WORD;
    }
    case "eth_getLogs":
      return LOGS;
    case "eth_getTransactionReceipt":
      return receipt;
    case "eth_getTransactionByHash":
      return transaction;
    case "eth_sendRawTransaction":
      sent++;
      return keccak256(params[0]);
    default:
      throw { code: -32601, message: `the mock node does not serve ${method}` };
  }
};

/** How many times each method was asked since the last `reset`. */
export const counts: Record<string, number> = {};
let counting = false;
/** Starts counting the requests, from zero. */
export const reset = () => {
  for (const key of Object.keys(counts)) delete counts[key];
  counting = true;
};
/** Stops counting and gives what was counted. */
export const counted = () => {
  counting = false;
  return { ...counts };
};
const count = (method: string, by = 1) => {
  if (counting) counts[method] = (counts[method] ?? 0) + by;
};

/** An EIP-1193 provider over {@link answer}: what viem's `custom` and ethect's `eip1193` take. */
export const provider = {
  request: async ({ method, params }: { method: string; params?: unknown }) => {
    count(method);
    return answer(method, (params ?? []) as ReadonlyArray<unknown>);
  },
  on: () => undefined,
  removeListener: () => undefined,
};

// ---------------------------------------------------------------------------
// HTTP

const texts = new Map<string, string>();
/** The answer of one call as JSON text: serialized once per method and params. */
const answerText = (method: string, params: ReadonlyArray<unknown>): string => {
  const key =
    method === "eth_call" || method === "eth_sendRawTransaction"
      ? `${method}${JSON.stringify(params)}`
      : `${method}${String(params[1] === true)}`;
  let text = texts.get(key);
  if (text === undefined) {
    try {
      text = `"result":${JSON.stringify(answer(method, params))}`;
    } catch (error) {
      text = `"error":${JSON.stringify(error)}`;
    }
    texts.set(key, text);
  }
  return text;
};

const one = (call: { id: unknown; method: string; params?: ReadonlyArray<unknown> }) => {
  count(call.method);
  return `{"jsonrpc":"2.0","id":${JSON.stringify(call.id)},${answerText(call.method, call.params ?? [])}}`;
};

let posts = 0;
/** How many HTTP requests were made since the last call. */
export const takePosts = () => {
  const made = posts;
  posts = 0;
  return made;
};

/** A `fetch` serving JSON-RPC from memory: what viem's `http({ fetchFn })` and Effect's `FetchHttpClient.Fetch` take. */
export const fetch = async (_url: unknown, init?: { body?: unknown }): Promise<Response> => {
  if (counting) posts++;
  const body = JSON.parse(String(init?.body));
  const text = Array.isArray(body) ? `[${body.map(one).join(",")}]` : one(body);
  return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
};
