import type { Trace } from "./trace.ts";

export const operations = {
  "reference/call": {
    question: "When does a call become a request?",
    paths: [
      {
        label: "Contract read",
        summary: "Follow one contract read from its arguments to its decoded result.",
        demo: {
          api: "yield* usdc.balanceOf(me)",
          moves: [
            ["pack", ["USDC", "balanceOf"], "Target", "USDC"],
            ["pack", ["0x70a08231", "USER"], "Data", "0x70a0…2266"],
            ["Node", "0x70a0…2266", "Result", "0x00…2a"],
            ["decode", "0x00…2a", "Result", "42n"],
          ],
        },
        names: ["Describe", "Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "`Erc20(USDC).balanceOf(me)` is `{ to, data }`. Nothing leaves the program.",
            "{ to, data }",
          ],
          [
            "Program",
            "Run it: the reader of the fiber encodes the selector and arguments.",
            "Encode calldata",
          ],
          ["Node", "Execute this single read with `eth_call`.", "eth_call"],
          ["Program", "Decode the return value or the function’s revert data.", "Decode result"],
        ],
      },
      {
        label: "With a block number",
        summary: "Get the block height alongside the other values in a batch.",
        demo: {
          api: "Call.all([a, b, Call.blockNumber])",
          moves: [
            ["pack", ["symbol", "balance", "block"], "Reads", "3"],
            ["Node", "aggregate3", "At block", "#105"],
            ["decode", "3 results", "Tuple", "USDC,42,105"],
          ],
        },
        names: ["Group", "Batch", "Decode"],
        steps: [
          [
            "Program",
            "Group two compatible reads and `Call.blockNumber` with `Call.all`.",
            "Call.all",
          ],
          [
            "Node",
            "Run both reads and `getBlockNumber()` inside one Multicall3 `eth_call`.",
            "Multicall3",
          ],
          [
            "Program",
            "Decode the two values and the number of their block, in order.",
            "Values + block",
          ],
        ],
      },
    ],
  },
  "reference/call/all": {
    family: "batch",
    question: "How many requests execute three compatible contract reads?",
    paths: [
      {
        label: "Default",
        summary: "Combine three reads and unpack one response in input order.",
        names: ["Encode", "Batch", "Decode"],
        steps: [
          [
            "Program",
            "Encode `symbol`, `decimals` and `balanceOf` locally. No RPC.",
            "Encode 3 reads",
          ],
          ["Node", "Run `aggregate3([a, b, c])` on Multicall3 in one `eth_call`.", "1 × eth_call"],
          [
            "Program",
            "Decode `USDC`, `6` and `42191050n` in input order. No further RPC.",
            "3 ordered results",
          ],
        ],
      },
      {
        label: "Call.direct",
        summary:
          "Run the same three reads on the reader that does not batch and compare the number of requests.",
        names: ["Encode", "Direct", "Decode"],
        steps: [
          ["Program", "Encode the same three reads. Skip aggregation.", "Encode 3 reads"],
          [
            "Node",
            "Run three separate `eth_call` requests, one per contract read.",
            "3 × eth_call",
          ],
          [
            "Program",
            "Decode the same result shape locally. A moving block tag can resolve differently between requests.",
            "3 ordered results",
          ],
        ],
      },
    ],
  },
  "reference/call/batching": {
    family: "batch",
    question: "Which path does the reader take when the group closes?",
    paths: [
      {
        label: "Multicall3",
        summary:
          "Read one owner’s balance on tokens A, B and A again. B reverts. Both copies of A still get the balance.",
        names: ["Group", "Dedupe", "Batch", "Restore"],
        steps: [
          [
            "Program",
            "Queue three `balanceOf(me)` reads at one block on the same transport before the grouping window closes.",
            "Group reads",
          ],
          [
            "Program",
            "The two reads of A have identical arguments. Keep one A and one B. They fit in a single batch.",
            "Deduplicate",
          ],
          [
            "Node",
            "Tier 1: execute `aggregate3` with one `eth_call` to the deployed contract.",
            "1 · aggregate3",
          ],
          [
            "Program",
            "Return `42n` to both callers for A and the revert to the caller for B.",
            "Restore order",
          ],
        ],
      },
      {
        label: "Singleton",
        summary: "Look up a balance on token A with no other reads waiting.",
        names: ["Read", "Bypass", "Direct"],
        steps: [
          ["Program", "The grouping window closes with just one contract read.", "1 read"],
          [
            "Transport",
            "Skip Multicall3. Use the direct request for this call.",
            "Skip aggregation",
          ],
          ["Node", "Call `balanceOf(me)` on A directly and decode `42n`.", "Direct eth_call"],
        ],
      },
      {
        label: "No deployment",
        summary: "Read balances on A and B at block 105, before Multicall3 was deployed.",
        names: ["Empty", "Height", "Override", "Result"],
        steps: [
          [
            "Node",
            "Calling the Multicall3 address at block 105 returns `0x`.",
            "1 · Empty response",
          ],
          [
            "Transport",
            "Remember that Multicall3 is absent up to this height. Skip tier 1 there next time.",
            "Remember height",
          ],
          [
            "Node",
            "Tier 2: run the same call with Multicall3’s runtime code supplied as a state override.",
            "2 · State override",
          ],
          [
            "Transport",
            "Return `42n` for A and `7n` for B. Remember that this transport supports overrides.",
            "Override supported",
          ],
        ],
      },
      {
        label: "Override ignored",
        summary: "Read three token balances at the same height when the node ignores the override.",
        names: ["Override", "Empty", "Pin", "Direct"],
        steps: [
          [
            "Transport",
            "Start at tier 2 on a chain known to lack Multicall3.",
            "2 · State override",
          ],
          [
            "Node",
            "Return `0x` even with the code override. The override had no effect.",
            "Empty response",
          ],
          [
            "Transport",
            "Remember this limitation. Pin `latest` with `eth_blockNumber` for the group.",
            "Pin block",
          ],
          [
            "Node",
            "Call tokens A, B and C directly at block 105. The balances are `42n`, `7n` and `19n`.",
            "3 · Direct reads",
          ],
        ],
      },
      {
        label: "Override error",
        summary:
          "Try four token balances. A probe tells the reader whether to split the batch or call A, B, C and D directly.",
        names: ["Error", "Probe", "Split", "Direct"],
        steps: [
          ["Node", "Reject the first aggregate request with a code override.", "Override rejected"],
          [
            "Transport",
            "Probe with a small `aggregate3` containing only `getChainId()` and the override.",
            "Probe getChainId()",
          ],
          [
            "Program",
            "If the probe works, halve the oversized piece. A single remaining call runs directly.",
            "Success → split",
          ],
          [
            "Transport",
            "If the probe fails instead, remember the refusal and use tier 3 for this group.",
            "Failure → tier 3",
          ],
        ],
      },
    ],
  },
  "reference/call/read": {
    question: "What comes back from a single contract read?",
    paths: [
      {
        label: "Success",
        summary: "Decode the return bytes of a successful contract read.",
        demo: {
          api: "yield* usdc.balanceOf(me)",
          moves: [
            ["pack", ["balanceOf", "USER"], "Data", "0x70a0…2266"],
            ["Node", "0x70a0…2266", "Reply", "0x00…2a"],
            ["decode", "0x00…2a", "Balance", "42n"],
          ],
        },
        names: ["Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Find `Call.Reader` in the fiber, then encode the selector and arguments. This read has no neighbours.",
            "Encode calldata",
          ],
          ["Node", 'Execute `eth_call({ to, data }, "latest")`. Return the bytes.', "eth_call"],
          ["Program", "Decode those bytes with the function’s return type.", "Decode bytes"],
        ],
      },
      {
        label: "Revert",
        summary: "Match the contract’s revert bytes to a declared error.",
        demo: {
          api: "yield* Nft(NFT).ownerOf(42n)",
          moves: [
            ["pack", ["ownerOf", "42n"], "Data", "0x6352…2a"],
            ["Node", "0x6352…2a", "Revert", "0x7e27…2a", true],
            ["decode", "0x7e27…2a", "Missing ID", "42n"],
          ],
        },
        names: ["Encode", "Revert", "Match"],
        steps: [
          [
            "Program",
            "Encode the call and pass its block and options to the reader.",
            "Encode calldata",
          ],
          ["Node", "Return a revert from `eth_call` instead of a value.", "Revert data"],
          [
            "Program",
            "Match the revert data against the function’s declared errors locally.",
            "Match error",
          ],
        ],
      },
      {
        label: "Kept",
        summary: "Read `decimals` again: its definition keeps it for good, so nothing is sent.",
        demo: {
          api: "yield* usdc.decimals()",
          moves: [
            ["store", "0xa0b8…:0x313c…", "Memory", "6"],
            ["select", ["memory", "node"], "Source", "memory"],
          ],
        },
        names: ["Look up", "Answer"],
        steps: [
          [
            "Program",
            "Find `Call.Reader`, encode the call, and look its key up in the memory of `decimals`.",
            "Cache.get: kept",
          ],
          [
            "Program",
            "`decimals` is kept for good: `6` is given, and nothing is sent.",
            "No request",
          ],
        ],
      },
    ],
  },
  "reference/call/ccip-read": {
    question: "Who is asked when a contract keeps its data on a server?",
    paths: [
      {
        label: "Followed",
        summary: "Read a price kept on a server, and checked by the contract.",
        demo: {
          api: "priceOf(id) → Call.ccipRead",
          moves: [
            ["Node", "priceOf(id)", "Lookup", "Offchain"],
            ["test", ["sender", "contract"], "Sender", "Match"],
            ["Gateway", "GET id", "Answer", "1000 + sig"],
            ["Node", "1000 + sig", "Answer", "0x03e8"],
            ["decode", "0x03e8", "Answer", "1000n"],
          ],
        },
        names: ["Read", "Sender", "Server", "Check", "Decode"],
        steps: [
          [
            "Node",
            "Revert the read with `OffchainLookup`, which names a server.",
            "OffchainLookup",
          ],
          [
            "Program",
            "Check that the lookup is in the name of the contract called.",
            "Check the sender",
          ],
          ["Service", "Answer the request with the price and its signature.", "Server answers"],
          ["Node", "Call the contract back: it checks the signature.", "priceCallback"],
          [
            "Program",
            "Decode what the contract returned, not what the server said.",
            "Decode the price",
          ],
        ],
      },
      {
        label: "Host refused",
        summary: "Send nothing to a server the program did not name.",
        demo: {
          api: 'Call.ccipRead({ hosts: ["prices.example.com"] })',
          moves: [
            ["Node", "priceOf(id)", "Lookup", "Offchain"],
            ["test", ["other host", "hosts"], "Host", "Unknown", true],
            ["store", "Unknown", "Error", "Unreachable", true],
          ],
        },
        names: ["Read", "Host", "Refuse"],
        steps: [
          ["Node", "Revert the read with a lookup on another host.", "OffchainLookup"],
          ["Program", "Look for the host in `hosts`. It is not there.", "Not in hosts"],
          ["Program", "Fail with a `TransportError` that names the host.", "TransportError"],
        ],
      },
    ],
  },
  "reference/call/reader": {
    question: "Which RPC does `Call.direct` use?",
    paths: [
      {
        label: "Contract",
        summary: "Send a contract’s calldata to the node and return the bytes.",
        demo: {
          api: "yield* usdc.balanceOf(me)",
          moves: [
            ["pack", ["USDC", "balanceOf"], "Data", "0x70a0…2266"],
            ["Node", "0x70a0…2266", "Reply", "0x00…2a"],
            ["decode", "0x00…2a", "Result", "42n"],
          ],
        },
        names: ["Describe", "Call", "Bytes"],
        steps: [
          ["Program", "Give the reader the encoded `to` and `data` fields.", "{ to, data }"],
          ["Transport", "Pass the block and any overrides to a single `eth_call`.", "eth_call"],
          [
            "Node",
            "The reader returns the bytes ending in `2a`. Its `read` decodes the balance as `42n`.",
            "Return bytes",
          ],
        ],
      },
      {
        label: "Balance",
        summary: "Choose the native balance method for a balance lookup.",
        demo: {
          api: "yield* Call.balance(user)",
          moves: [
            ["store", "0xf39f…2266", "Account", "0xf39f…2266"],
            ["select", ["eth_call", "getBalance"], "RPC", "getBalance"],
            ["Node", "0xf39f…2266", "Wei", "1000n"],
          ],
        },
        names: ["Describe", "Select", "Read"],
        steps: [
          ["Program", "Request `Call.balance(account)` without overrides.", "Call.balance"],
          ["Transport", "Choose the state method rather than a contract call.", "Select method"],
          [
            "Node",
            "Return the balance in wei from `eth_getBalance(account, block)`.",
            "eth_getBalance",
          ],
        ],
      },
    ],
  },
  "reference/call/state": {
    question: "Which block does the number describe?",
    paths: [
      {
        label: "Alone",
        summary: "Read the current height with one direct request.",
        demo: {
          api: "yield* Call.blockNumber",
          moves: [
            ["store", "latest", "Read", "latest"],
            ["Node", "blockNumber", "Hex", "0x69"],
            ["decode", "0x69", "Head", "105n"],
          ],
        },
        names: ["Describe", "Read", "Height"],
        steps: [
          ["Program", "Read `Call.blockNumber` on its own at `latest`.", "Call.blockNumber"],
          ["Node", "Answer `eth_blockNumber` with the current height.", "eth_blockNumber"],
          ["Program", "Keep this number as `head`. A later request may see a new block.", "head"],
        ],
      },
      {
        label: "In the portfolio",
        summary: "Include the height in the same batch as the portfolio balances.",
        demo: {
          api: "Call.all → portfolio",
          moves: [
            ["pack", ["block + time", "ETH", "USDC"], "Reads", "4"],
            ["Node", "aggregate3", "At block", "#105"],
            ["decode", "ETH · USDC", "Balances", "2 · 15"],
          ],
        },
        names: ["Group", "Batch", "Decode"],
        steps: [
          [
            "Program",
            "Put the block number, timestamp and both balances in `Call.all`.",
            "Group 4 reads",
          ],
          [
            "Node",
            "On mainnet, execute `getBlockNumber()` and the other getters inside the same Multicall3 call.",
            "Multicall3",
          ],
          [
            "Program",
            "Decode `block`, `time`, `ether` and `tokens` from the same state.",
            "4 ordered results",
          ],
        ],
      },
    ],
  },
  "reference/call/options": {
    question: "Which block wins when a read has its own option?",
    paths: [
      {
        label: "Inherited block",
        summary: "Give reads a shared block number through the surrounding Effect.",
        demo: {
          api: "Call.block(19_000_000n)",
          moves: [
            ["store", "19000000n", "Block", "19000000"],
            ["pack", ["totalAssets", "balanceOf"], "Reads", "2"],
            ["Node", "at 19000000", "Values", "80n · 12n"],
          ],
        },
        names: ["Set", "Inherit", "Read"],
        steps: [
          ["Program", "Pipe `Call.block(19_000_000n)` around the program. No RPC.", "19_000_000n"],
          [
            "Program",
            "Use that number for both `totalAssets()` and `balanceOf(user)`.",
            "Inherit block",
          ],
          ["Node", "Execute the two sequential reads at block 19,000,000.", "Block 19,000,000"],
        ],
      },
      {
        label: "Explicit option",
        summary: "Set a different block on one read and see which number wins.",
        demo: {
          api: "read.pipe(Call.block(18_000_000n))",
          moves: [
            ["store", "19000000n", "Default", "19000000"],
            ["select", ["19000000", "18000000"], "Override", "18000000"],
            ["Node", "19M then 18M", "Balances", "12n · 8n"],
          ],
        },
        names: ["Set", "Override", "Read"],
        steps: [
          ["Program", "Set the same default for two balance reads.", "19_000_000n"],
          [
            "Program",
            "The second read is piped with its own `Call.block(18_000_000n)`. The nearest wins.",
            "Override block",
          ],
          ["Node", "Read at 19,000,000 first, then at 18,000,000.", "19M → 18M"],
        ],
      },
    ],
  },
  "reference/call/raw": {
    question: "What comes back from bytes read at an address?",
    paths: [
      {
        label: "Bytes",
        summary: "Read the selector of `totalSupply()` at USDC and keep the bytes as they come.",
        demo: {
          api: 'Call.raw({ to: USDC, data: "0x18160ddd" })',
          moves: [
            ["store", "0x18160ddd", "Data", "0x18160ddd"],
            ["Node", "0x18160ddd", "Reply", "0x00…2a"],
            ["store", "0x00…2a", "Bytes", "0x00…2a"],
          ],
        },
        names: ["Describe", "Call", "Bytes"],
        steps: [
          ["Program", "Keep `{ to, data }` as given. Nothing is encoded.", "{ to, data }"],
          ["Node", "Execute `eth_call`, alone or in the reader's multicall.", "eth_call"],
          ["Program", "Give the bytes back as a `Hex`. Nothing is decoded.", "Hex"],
        ],
      },
    ],
  },
  "reference/call/caching": {
    question: "Where does an answer come from?",
    paths: [
      {
        label: "First read",
        summary: "Read `decimals` once: nothing is kept, so the node is asked and the answer kept.",
        demo: {
          api: "yield* usdc.decimals()",
          moves: [
            ["store", "0xa0b8…:0x313c…", "Memory", "miss"],
            ["Node", "0x313ce567", "Reply", "0x00…06"],
            ["store", "0x00…06", "Memory", "6 · for good"],
          ],
        },
        names: ["Look up", "Ask", "Keep"],
        steps: [
          [
            "Program",
            "Look the key up in the memory of `decimals` on chain 1. Nothing is kept.",
            "Cache.get: miss",
          ],
          ["Node", "Answer `decimals()` in the `eth_call` of its wave.", "eth_call"],
          ["Program", 'Keep `6` under the key: the rule says `"Infinity"`.', "Kept for good"],
        ],
      },
      {
        label: "Later read",
        summary: "Read `decimals` again, anywhere in the process: the answer is in memory.",
        demo: {
          api: "yield* usdc.decimals()",
          moves: [
            ["store", "0xa0b8…:0x313c…", "Memory", "6"],
            ["select", ["memory", "node"], "Source", "memory"],
          ],
        },
        names: ["Look up", "Answer"],
        steps: [
          ["Program", "Look the key up: the answer is kept.", "Cache.get: kept"],
          ["Program", "Give `6`. No request leaves the program.", "No request"],
        ],
      },
      {
        label: "No rule",
        summary: "Read `balanceOf`: it has no rule, so the read goes past the cache.",
        demo: {
          api: "yield* usdc.balanceOf(me)",
          moves: [
            ["Node", "0x70a08231…", "Reply", "0x…"],
            ["select", ["memory", "node"], "Source", "node"],
          ],
        },
        names: ["Ask", "Answer"],
        steps: [
          ["Node", "Answer `balanceOf(me)`. No memory is looked at, and no store.", "eth_call"],
          ["Program", "Give the balance. Nothing is kept: the next read asks again.", "Not kept"],
        ],
      },
      {
        label: "With a store",
        summary: "After a restart the memory is empty: the store answers before the node.",
        demo: {
          api: "Call.caching({ store })",
          moves: [
            ["store", "0xa0b8…:0x313c…", "Memory", "miss"],
            ["Store", "1:0xa0b8…", "Bytes", "0x00…06"],
            ["store", "0x00…06", "Memory", "6"],
          ],
        },
        names: ["Look up", "Store", "Keep"],
        steps: [
          ["Program", "A new process: the memory of `decimals` is empty.", "Cache.get: miss"],
          [
            "Service",
            "`store.get` gives the bytes kept under the chain id and the key.",
            "store.get",
          ],
          [
            "Program",
            "Decode them and keep `6` for the rule's whole time. The node is not asked.",
            "Kept again",
          ],
        ],
      },
    ],
  },
  "reference/call/cache": {
    question: "What does a program send when it seeds the memory?",
    paths: [
      {
        label: "Seed",
        summary: "Put the decimals a token list gives in memory, then read them.",
        demo: {
          api: "Cache.set(units, key, 6)",
          moves: [
            ["pack", ["USDC", "decimals"], "Key", "0xa0b8…:0x313c…"],
            ["store", "6", "Memory", "6"],
            ["select", ["memory", "node"], "Source", "memory"],
          ],
        },
        names: ["Key", "Set", "Read"],
        steps: [
          [
            "Program",
            '`Call.cacheKey` encodes the call. No block: `decimals` is kept for `"Infinity"`.',
            "Call.cacheKey",
          ],
          ["Program", "`Cache.set` puts the list's `6` under that key.", "Cache.set"],
          [
            "Program",
            "`Erc20(USDC).decimals()` is answered from memory. No request.",
            "No request",
          ],
        ],
      },
      {
        label: "Get a key",
        summary: "`Cache.get` of a key that is not kept reads it, as a read of the call would.",
        demo: {
          api: "Cache.get(units, key)",
          moves: [
            ["store", "0xa0b8…:0x313c…", "Memory", "miss"],
            ["Node", "0x313ce567", "Reply", "0x00…06"],
            ["store", "0x00…06", "Memory", "6"],
          ],
        },
        names: ["Look up", "Ask", "Keep"],
        steps: [
          ["Program", "The key is not kept.", "Cache.get: miss"],
          [
            "Node",
            "The read the key stands for leaves through the reader in context, at `latest`.",
            "eth_call",
          ],
          ["Program", "Decode and keep `6`, as a read would.", "Kept for good"],
        ],
      },
    ],
  },
  "reference/call/dehydrate": {
    question: "What does the server send, and what does the browser ask?",
    paths: [
      {
        label: "Server",
        summary: "Read the card, then send what the memories keep.",
        demo: {
          api: "yield* Call.dehydrate",
          moves: [
            ["Node", "3 calls", "Replies", "3 answers"],
            ["pack", ["symbol", "decimals"], "Sent", "2 entries"],
          ],
        },
        names: ["Read", "Send"],
        steps: [
          ["Node", "The card asks its three reads in one `eth_call`.", "1 request"],
          [
            "Program",
            "Each answer kept by a rule, encoded back to its bytes. `balanceOf` has no rule.",
            "Call.dehydrate",
          ],
        ],
      },
      {
        label: "Browser",
        summary: "Take what was sent, then read the same card.",
        demo: {
          api: "yield* Call.hydrate(sent.cache)",
          moves: [
            ["store", "entries", "Hydrated", "by key"],
            ["select", ["entry", "node"], "Source", "entry"],
            ["Node", "balanceOf", "Replies", "1500000"],
          ],
        },
        names: ["Take", "Serve", "Ask"],
        steps: [
          ["Program", "The entries are held by key. None is decoded.", "Call.hydrate"],
          [
            "Program",
            "`decimals` misses the memory and takes its entry: decoded, kept by its rule, never past its `until`.",
            "No request",
          ],
          ["Node", "`balanceOf` has no entry: the node is asked.", "1 call"],
        ],
      },
    ],
  },
  "reference/fn/at": {
    question: "What does `at` give for a read and for a write?",
    paths: [
      {
        label: "A read",
        summary: "Put `getReserves()` at a pair and run it.",
        demo: {
          api: "yield* getReserves().at(PAIR)",
          moves: [
            ["pack", ["getReserves", "PAIR"], "Call", "Read"],
            ["Node", "0x0902f1ac", "Reply", "0x00…"],
            ["decode", "0x00…", "Reserves", "r0 · r1 · t"],
          ],
        },
        names: ["At", "Call", "Decode"],
        steps: [
          ["Program", "`at` makes the call of a view: an effect. No RPC.", "Call.Read"],
          ["Node", "Running it sends `eth_call` through the reader.", "eth_call"],
          ["Program", "Decode the three reserves by name.", "Decode result"],
        ],
      },
      {
        label: "A write",
        summary: "Put `skim(me)` at a pair: data, sent with `Tx.send`.",
        demo: {
          api: "skim(me).at(PAIR).pipe(Tx.send)",
          moves: [
            ["pack", ["skim", "PAIR"], "Call", "Write"],
            ["select", ["run", "Tx.send"], "Verb", "Tx.send"],
            ["Node", "raw tx", "Receipt", "success"],
          ],
        },
        names: ["At", "Verb", "Send"],
        steps: [
          [
            "Program",
            "`at` makes the call of a nonpayable function: data, no effect.",
            "Call.Write",
          ],
          ["Program", "Only a verb sends it: `Tx.send`.", "Tx.send"],
          ["Node", "The signer sends it and the node gives the receipt.", "Receipt"],
        ],
      },
    ],
  },
  "reference/fn/optional": {
    question: "What does `Fn.optional(Erc20.symbol)` give a token without `symbol`?",
    paths: [
      {
        label: "No symbol",
        summary: "Read the symbol of a token that has none: the contract reverts with no data.",
        demo: {
          api: "yield* symbolOf().at(token)",
          moves: [
            ["Node", "0x95d89b41", "Reply", "revert 0x"],
            ["test", ["revert", "no data"], "Answer", "0x"],
            ["decode", "0x", "Symbol", "None"],
          ],
        },
        names: ["Ask", "Absent", "Decode"],
        steps: [
          [
            "Node",
            "Run `symbol()` in the `eth_call` of its wave: it reverts with no data.",
            "eth_call",
          ],
          [
            "Program",
            "A revert with no data is an answer of no bytes. With data, it would fail.",
            "Revert 0x: answer 0x",
          ],
          ["Program", "No bytes decode as `None`. A duration does not keep it.", "None"],
        ],
      },
      {
        label: "A symbol",
        summary:
          "Read the symbol of USDC: the answer is decoded, and kept by the rule of `symbol`.",
        demo: {
          api: "yield* symbolOf().at(USDC)",
          moves: [
            ["Node", "0x95d89b41", "Reply", "0x00…20…USDC"],
            ["decode", "0x00…20…USDC", "Symbol", "Some(USDC)"],
            ["store", "Some(USDC)", "Memory", "a day"],
          ],
        },
        names: ["Ask", "Decode", "Keep"],
        steps: [
          ["Node", "Run `symbol()`: it answers a string.", "eth_call"],
          ["Program", "Decode it as `symbol` does, then wrap it: `Some`.", "Some(USDC)"],
          [
            "Program",
            'The rule of `symbol`, `"1 day"`, keeps a `Some`: the next read asks nothing.',
            "Kept a day",
          ],
        ],
      },
    ],
  },
  "reference/fn/first-of": {
    question: "What does `underlyingOf().at(cUSDC)` ask, and what does it remember?",
    paths: [
      {
        label: "First read",
        summary:
          "Read the asset under cUSDC: the four functions together, the first that answers wins.",
        demo: {
          api: "yield* underlyingOf().at(cUSDC)",
          moves: [
            ["Node", "4 calls", "Replies", "3 reverts · USDC"],
            ["select", ["3 reverts", "underlying"], "Answered", "underlying"],
            ["store", "underlying", "Remember", "cUSDC → underlying"],
          ],
        },
        names: ["Ask", "Pick", "Remember"],
        steps: [
          [
            "Node",
            "`asset()`, `underlying()`, `UNDERLYING_ASSET_ADDRESS()` and `token()` in one `aggregate3`.",
            "4 calls, 1 request",
          ],
          [
            "Program",
            "Three revert with no data: they move on. `underlying()` answers an address.",
            "underlying() answers",
          ],
          [
            "Program",
            "Remember `underlying()` for cUSDC, on this chain. Its answer is kept by the rule.",
            "Remembered",
          ],
        ],
      },
      {
        label: "Next read",
        summary:
          "A read the memory misses, with no `cache` or past its capacity: the one that answered is asked alone.",
        demo: {
          api: "yield* underlyingOf().at(cUSDC)",
          moves: [
            ["store", "cUSDC", "Remember", "underlying"],
            ["Node", "underlying()", "Replies", "USDC"],
          ],
        },
        names: ["Recall", "Ask"],
        steps: [
          ["Program", "cUSDC answered `underlying()` before.", "Remembered"],
          [
            "Node",
            "`underlying()` alone. Had it given no answer, the four would be asked again.",
            "1 call, 1 request",
          ],
        ],
      },
    ],
  },
  "reference/fn/encode-output": {
    question: "How does a test answer `balanceOf` with 7?",
    paths: [
      {
        label: "One value",
        summary: "Encode what the function returns, and answer the read with it.",
        demo: {
          api: "Fn.encodeOutput(Erc20.balanceOf, 7n)",
          moves: [
            ["pack", ["uint256", "7n"], "Bytes", "0x00…07"],
            ["Mock", "0x70a08231…", "Reply", "0x00…07"],
            ["decode", "0x00…07", "Balance", "7n"],
          ],
        },
        names: ["Encode", "Answer", "Decode"],
        steps: [
          ["Program", "Encode the value with the output type of `balanceOf`.", "Encode the output"],
          ["Service", "The mock answers the `eth_call` of the read with these bytes.", "eth_call"],
          ["Program", "The read decodes them, as it does those of a node.", "Decode the output"],
        ],
      },
      {
        label: "A value refused",
        summary: "Give a value the function cannot return.",
        demo: {
          api: "Fn.encodeOutput(Erc20.balanceOf, -1n)",
          moves: [
            ["test", ["uint256", "-1n"], "Fits", "No", true],
            ["store", "balanceOf: …", "Error", "AbiError", true],
          ],
        },
        names: ["Check", "Fail"],
        steps: [
          ["Program", "A `uint256` is not negative.", "Check the value"],
          [
            "Program",
            "The effect fails before any byte is written. The message names the function.",
            "Refuse the value",
          ],
        ],
      },
    ],
  },
  "reference/err/encode": {
    question: "How does a test revert with an error of the contract?",
    paths: [
      {
        label: "A custom error",
        summary: "Encode the error, and refuse the read with it.",
        demo: {
          api: "Err.encode(new NonexistentToken({ tokenId: 7n }))",
          moves: [
            ["pack", ["0x7e273289", "7n"], "Data", "0x7e27…07"],
            ["Mock", "eth_call", "Reply", "revert", true],
            ["decode", "0x7e27…07", "Error", "tokenId: 7n"],
          ],
        },
        names: ["Encode", "Revert", "Decode"],
        steps: [
          ["Program", "Write the selector of the error, then its fields.", "Encode the error"],
          ["Service", "The mock refuses the `eth_call`: code 3, with the data.", "eth_call"],
          [
            "Program",
            "The read fails with the error its function declares, its fields read back.",
            "Decode the revert",
          ],
        ],
      },
      {
        label: "Another error",
        summary: "Give an error that no contract raises.",
        demo: {
          api: "Err.encode(txReverted)",
          moves: [
            ["test", ["TxReverted", "selector"], "Error", "AbiError", true],
            ["pack", ["reason", "its fields"], "Data", "0x7e27…07"],
          ],
        },
        names: ["Check", "Reason"],
        steps: [
          ["Program", "A `TxReverted` has no selector: the effect fails.", "Refuse the error"],
          [
            "Program",
            "Its `reason` is the error of the contract. Give that one.",
            "Encode its reason",
          ],
        ],
      },
    ],
  },
  "reference/ev/encode": {
    question: "Which part of the log holds each field of a `Transfer`?",
    paths: [
      {
        label: "Transfer",
        summary: "Encode a transfer of 7 from Alice to Bob.",
        demo: {
          api: "Ev.encode(Erc20.Transfer, { from, to, value: 7n })",
          moves: [
            ["hash", "Transfer(…)", "Topics", "0xddf2…"],
            ["pack", ["Alice", "Bob"], "Topics", "3 words"],
            ["pack", ["uint256", "7n"], "Data", "0x00…07"],
          ],
        },
        names: ["Topic", "Indexed", "Data"],
        steps: [
          [
            "Program",
            "The first topic is the hash of `Transfer(address,address,uint256)`.",
            "Hash the signature",
          ],
          ["Program", "`from` and `to` are indexed: one topic each.", "Encode the indexed"],
          ["Program", "`value` is not: it goes in the data.", "Encode the others"],
        ],
      },
      {
        label: "An indexed string",
        summary: "Encode an event whose indexed field is a text.",
        demo: {
          api: "Ev.encode(Named, { name: hash })",
          moves: [
            ["hash", "alice", "Name", "0x9c02…"],
            ["pack", "0x9c02…", "Topics", "2 words"],
          ],
        },
        names: ["Hash", "Indexed"],
        steps: [
          ["Program", 'Hash the text yourself: `Hash.keccak256Utf8("alice")`.', "Hash the text"],
          ["Program", "The topic holds the hash. The text is nowhere in the log.", "Encode it"],
        ],
      },
    ],
  },
  "reference/tx/options": {
    question: "Which confirmations does a send wait for?",
    paths: [
      {
        label: "Piped",
        summary: 'Pipe `Tx.confirmations("safe")` around a program of two sends.',
        demo: {
          api: 'program.pipe(Tx.confirmations("safe"))',
          moves: [
            ["store", "safe", "Depth", "safe"],
            ["pack", ["approve", "deposit"], "Sends", "2"],
            ["Node", "receipts", "Waited", "safe · safe"],
          ],
        },
        names: ["Set", "Inherit", "Wait"],
        steps: [
          ["Program", 'Pipe `Tx.confirmations("safe")`. No RPC.', "safe"],
          ["Program", "Both sends inside read it when they merge their options.", "Inherit depth"],
          ["Node", "Each receipt is given once its block is safe.", "eth_getBlockByNumber"],
        ],
      },
      {
        label: "The key",
        summary: "Give one send `{ confirmations: 2 }` inside the same program.",
        demo: {
          api: "Tx.send(call, { confirmations: 2 })",
          moves: [
            ["store", "safe", "Piped", "safe"],
            ["select", ["safe", "2"], "Key", "2"],
            ["Node", "receipt", "Waited", "2 blocks"],
          ],
        },
        names: ["Set", "Key", "Wait"],
        steps: [
          ["Program", 'The program is piped with `"safe"`.', "safe"],
          ["Program", "The key of the verb is closer to the send. It wins.", "Key wins"],
          ["Node", "The receipt is given two blocks deep.", "2 confirmations"],
        ],
      },
    ],
  },
  "reference/tx": {
    question: "Which part of a send confirms inclusion?",
    paths: [
      {
        label: "One wallet call",
        summary: "Follow one wallet payment from planning to a mined receipt.",
        demo: {
          api: "Tx.plan → Tx.submit → Tx.wait",
          moves: [
            ["pack", ["send 1 USDC", "Bob"], "Steps", "1"],
            ["Wallet", "send 1 USDC", "Hash", "0xa1…7e"],
            ["store", "0xa1…7e", "Status", "Pending"],
            ["Node", "0xa1…7e", "Status", "Mined #105"],
          ],
        },
        names: ["Plan", "Send", "Hash", "Receipt"],
        steps: [
          [
            "Program",
            "Use `Tx.plan` to describe a single step without prompting for a signature.",
            "Tx.plan",
          ],
          [
            "Wallet",
            "Check the chain and handle `eth_sendTransaction` when `Tx.submit` runs.",
            "eth_sendTransaction",
          ],
          ["Program", "Keep the transaction hash. It is not a receipt.", "Transaction hash"],
          ["Node", "Answer `Tx.wait` with a receipt once the transaction lands.", "Mined receipt"],
        ],
      },
    ],
  },
  "reference/tx/broadcast": {
    question: "Where do the signed bytes go?",
    paths: [
      {
        label: "Default",
        summary: "Submit the signed bytes to the configured node.",
        demo: {
          api: "Tx.Broadcast → Eth.sendRawTransaction",
          moves: [
            ["sign", "nonce 7", "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "RPC", "0x9f…1a"],
            ["store", "0x9f…1a", "Pending", "0x9f…1a"],
          ],
        },
        names: ["Sign", "Submit", "Hash"],
        steps: [
          [
            "Signer",
            "Sign the transaction locally and hand the raw bytes to `Tx.Broadcast`.",
            "Local signature",
          ],
          [
            "Transport",
            "Forward `eth_sendRawTransaction(raw)` on the current transport.",
            "eth_sendRawTransaction",
          ],
          ["Node", "Return the hash. Inclusion is checked separately.", "Transaction hash"],
        ],
      },
      {
        label: "Relay",
        summary: "Send the signed bytes through a custom relay.",
        demo: {
          api: "Tx.Broadcast → ViaRelay",
          moves: [
            ["store", "ViaRelay", "Route", "Relay"],
            ["Relay", "0x02…ab", "RPC", "0x9f…1a"],
            ["store", "0x9f…1a", "Pending", "0x9f…1a"],
          ],
        },
        names: ["Route", "Relay", "Hash"],
        steps: [
          ["Program", "Provide `ViaRelay` for the locally signed submission.", "ViaRelay"],
          [
            "Transport",
            "Send the signed bytes through the relay’s transport instead.",
            "Relay submission",
          ],
          [
            "Program",
            "Receive the hash. Other node requests still use the original transport.",
            "Transaction hash",
          ],
        ],
      },
    ],
  },
  "reference/tx/sync": {
    question: "When does the node answer?",
    paths: [
      {
        label: "Tx.sync()",
        summary: "The node holds its answer until the transaction is in a block.",
        demo: {
          api: "Tx.send(call).pipe(Tx.sync())",
          moves: [
            ["sign", "nonce 7", "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "Mined", "block 100"],
            ["store", "block 100", "Receipt", "success"],
          ],
        },
        names: ["Sign", "Hold", "Receipt"],
        steps: [
          ["Signer", "Sign the transaction in your program.", "Local signature"],
          ["Node", "Take it, and answer once it is in a block.", "sendRawTransactionSync"],
          ["Program", "The receipt came with the answer. The chain has its block.", "Receipt"],
        ],
      },
      {
        label: "Not in time",
        summary: "No block had it within 5 seconds. The wait goes on.",
        demo: {
          api: "Tx.send(call).pipe(Tx.sync())",
          moves: [
            ["Node", "0x02…ab", "5 seconds", "not mined"],
            ["Node", "heads", "Mined", "block 101"],
            ["Node", "receipt", "Receipt", "success"],
          ],
        },
        names: ["Hold", "Heads", "Receipt"],
        steps: [
          [
            "Node",
            "Answer that it has the transaction, in no block yet.",
            "sendRawTransactionSync",
          ],
          ["Node", "Look at each new block. Nothing is sent again.", "eth_getBlockByNumber"],
          ["Node", "Read the receipt once it is mined.", "getTransactionReceipt"],
        ],
      },
    ],
  },
  "reference/tx/fees": {
    question: "Who decides what a unit of gas is worth?",
    paths: [
      {
        label: "By default",
        summary: "Twice the base fee, and the tip of the node.",
        demo: {
          api: "Tx.send(transfer)",
          moves: [
            ["Node", "base · tip", "Now", "10 · 1 gwei"],
            ["pack", ["10 · 1 gwei", "2 × base"], "Cap", "21 gwei"],
            ["sign", "21 gwei", "Signed", "0x02…ab"],
          ],
        },
        names: ["Ask", "Rule", "Sign"],
        steps: [
          ["Node", "Say the base fee of the latest block, and a tip.", "Base fee and tip"],
          ["Program", "The default of `Tx.Fees` doubles the base fee and adds the tip.", "Cap"],
          ["Signer", "Sign with that cap. What is above base fee and tip is not paid.", "Fees"],
        ],
      },
      {
        label: "A rule of yours",
        summary: "The same questions, and another answer for every send inside.",
        demo: {
          api: "Effect.provideService(Tx.Fees, rule)",
          moves: [
            ["Node", "base · tip", "Now", "10 · 1 gwei"],
            ["pack", ["10 · 1 gwei", "1.2 × base"], "Cap", "13 gwei"],
            ["sign", "13 gwei", "Signed", "0x02…cd"],
          ],
        },
        names: ["Ask", "Rule", "Sign"],
        steps: [
          ["Node", "Say the base fee of the latest block, and a tip.", "Base fee and tip"],
          ["Program", "Your function gives the cap and the tip.", "maxFeePerGas and tip"],
          ["Signer", "Sign with what the rule gave.", "Fees"],
        ],
      },
      {
        label: "Too low",
        summary: "No block takes less than its base fee: nothing is signed.",
        demo: {
          api: "Effect.provideService(Tx.Fees, rule)",
          moves: [
            ["Node", "base · tip", "Now", "10 · 1 gwei"],
            ["pack", ["10 · 1 gwei", "fixed 9"], "Cap", "9 gwei"],
            ["store", "9 gwei", "Result", "FeeTooLow", true],
          ],
        },
        names: ["Ask", "Rule", "Refused"],
        steps: [
          ["Node", "Say the base fee of the latest block, and a tip.", "Base fee and tip"],
          ["Program", "Your function gives less than the base fee.", "maxFeePerGas"],
          ["Program", "Fail with both numbers in the message. Nothing is signed.", "FeeTooLow"],
        ],
      },
    ],
  },
  "reference/tx/prepare": {
    question: "How does a key that is elsewhere sign a call?",
    paths: [
      {
        label: "In time",
        summary: "Nothing else sends from the account: the nonce is still free.",
        demo: {
          api: "Tx.prepare(transfer, { from })",
          moves: [
            ["Node", "gas · fees · nonce", "Unsigned", "nonce 7"],
            ["sign", "nonce 7", "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "Receipt", "Success"],
          ],
        },
        names: ["Prepare", "Sign", "Mined"],
        steps: [
          ["Node", "Say the gas, the fees and the next nonce of the account.", "Tx.Prepared"],
          ["Signer", "Another process signs its digest.", "Transaction.digest"],
          ["Node", "Take the bytes, and mine them at nonce 7.", "Receipt"],
        ],
      },
      {
        label: "Too late",
        summary: "The account sent something else meanwhile, and took the nonce.",
        demo: {
          api: "Tx.prepare(transfer, { from })",
          moves: [
            ["Node", "gas · fees · nonce", "Unsigned", "nonce 7"],
            ["Node", "another at 7", "Next nonce", "8"],
            ["Node", "nonce 7", "Result", "Too low", true],
          ],
        },
        names: ["Prepare", "Taken", "Refused"],
        steps: [
          ["Node", "Say the gas, the fees and the next nonce of the account.", "Tx.Prepared"],
          ["Node", "Mine another transaction of the account at nonce 7.", "Nonce taken"],
          ["Node", "Refuse the one that was prepared. Prepare it again.", "nonce too low"],
        ],
      },
    ],
  },
  "reference/tx/gas-margin": {
    question: "Why ask for more gas than was measured?",
    paths: [
      {
        label: "With the margin",
        summary: "The call needs a little more in its own block, and has it.",
        demo: {
          api: "Vault.withdraw → Tx.send",
          moves: [
            ["Node", "estimateGas", "Estimate", "100_000"],
            ["pack", ["100_000", "+ 20%"], "Limit", "120_000"],
            ["Node", "108_000 used", "Receipt", "Success"],
          ],
        },
        names: ["Estimate", "Limit", "Mined"],
        steps: [
          ["Node", "Measure the withdrawal on the last block.", "eth_estimateGas"],
          ["Signer", "Add a fifth, and sign with that limit.", "Gas + 20%"],
          [
            "Node",
            "A deposit came first: the call uses more than was measured, and goes through.",
            "Mined receipt",
          ],
        ],
      },
      {
        label: "Without it",
        summary: "The same call with the estimate as its limit runs out of gas.",
        demo: {
          api: "Tx.GasMargin → 0",
          moves: [
            ["Node", "estimateGas", "Estimate", "100_000"],
            ["store", "100_000", "Limit", "100_000"],
            ["Node", "100_000 used", "Receipt", "Out of gas", true],
          ],
        },
        names: ["Estimate", "Limit", "Failed"],
        steps: [
          ["Node", "Measure the withdrawal on the last block.", "eth_estimateGas"],
          ["Signer", "Sign with the estimate as it is.", "Gas as measured"],
          [
            "Node",
            "The call needs 108,000 and stops at 100,000. The fee is paid all the same.",
            "TxReverted, outOfGas",
          ],
        ],
      },
      {
        label: "Several calls",
        summary: "What a call used says less than what it needs: a refund is added first.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "simulate × 2", "Gas used", "40k · 60k"],
            ["pack", ["40k · 60k", "× 1.25"], "Needed", "50k · 75k"],
            ["pack", ["50k · 75k", "+ 20%"], "Limits", "60k · 90k"],
          ],
        },
        names: ["Simulate", "Refund", "Margin"],
        steps: [
          ["Node", "Run both calls in order with `eth_simulateV1`.", "eth_simulateV1"],
          ["Signer", "Add a fourth: the most a refund can hide.", "Used + 25%"],
          ["Signer", "Add the fifth of `Tx.GasMargin`: half as much again in all.", "Gas + 50%"],
        ],
      },
    ],
  },
  "reference/tx/plan": {
    question: "How many steps will the signer need?",
    paths: [
      {
        label: "Atomic wallet",
        summary: "Ask whether the wallet can combine two calls into a single step.",
        demo: {
          api: "Tx.plan(calls)",
          moves: [
            ["pack", ["Alice", "chain 1"], "Sender", "Alice"],
            ["Wallet", "capabilities", "Atomic", "true"],
            ["pack", ["approve", "deposit"], "Plan", "1 step"],
          ],
        },
        names: ["Context", "Check", "Batch"],
        steps: [
          [
            "Program",
            "Resolve the sender and chain for two calls with the default batch policy.",
            "Sender + chain",
          ],
          [
            "Wallet",
            "Report atomic support through `wallet_getCapabilities` for that account and chain.",
            "wallet_getCapabilities",
          ],
          [
            "Program",
            "Return one atomic step containing both calls. No submission yet.",
            "1 atomic step",
          ],
        ],
      },
      {
        label: "batch: never",
        summary: "Force two steps and skip the wallet capability check.",
        demo: {
          api: 'Tx.plan(calls, { batch: "never" })',
          moves: [
            ["pack", ["Alice", "chain 1"], "Sender", "Alice"],
            ["store", "never", "Prompts", "0"],
            ["queue", ["approve", "deposit"], "Plan", "2 steps"],
          ],
        },
        names: ["Context", "Bypass", "Split"],
        steps: [
          ["Program", "Resolve the sender and chain for the same two calls.", "Sender + chain"],
          [
            "Program",
            "Skip the capability check because the calls must stay separate.",
            "Skip capabilities",
          ],
          ["Program", "Return two single-call steps. Neither is signed yet.", "2 separate steps"],
        ],
      },
    ],
  },
  "reference/tx/preconfirmed": {
    question: "What is known before the block?",
    paths: [
      {
        label: "Shown early",
        summary: "The node shows the block while it is being built.",
        demo: {
          api: "Tx.preconfirmed(hash)",
          moves: [
            ["Node", "0xa1…7e", "Receipt", "null"],
            ["Node", "0xa1…7e", "Early", "success"],
            ["store", "success", "Screen", "Almost there"],
          ],
        },
        names: ["Ask", "Early", "Show"],
        steps: [
          ["Node", "Say that there is no receipt yet.", "null"],
          ["Node", "Asked again 200 ms later: a receipt of the block being built.", "Receipt"],
          ["Program", "Give its status and its logs, with no block hash.", "Tx.Preconfirmed"],
        ],
      },
      {
        label: "With the block",
        summary: "The node shows nothing early: it comes with the block.",
        demo: {
          api: "Tx.preconfirmed(hash)",
          moves: [
            ["Node", "0xa1…7e", "Receipt", "null"],
            ["Node", "0xa1…7e", "Mined", "#105 ✓"],
            ["store", "#105 ✓", "Status", "success"],
          ],
        },
        names: ["Ask", "Mined", "Status"],
        steps: [
          ["Node", "Say that there is no receipt, every 200 ms.", "null"],
          ["Node", "Give the receipt once the block is there.", "Mined receipt"],
          ["Program", "Give the same value as on a chain that shows it early.", "Tx.Preconfirmed"],
        ],
      },
    ],
  },
  "reference/tx/receipt": {
    question: "What does one receipt check tell you?",
    paths: [
      {
        label: "No receipt",
        summary: "Look up a hash that has no receipt yet.",
        demo: {
          api: "Tx.receipt(hash)",
          moves: [
            ["Node", "0xa1…7e", "Receipt", "null"],
            ["decode", "null", "Option", "None"],
          ],
        },
        names: ["Pending", "None"],
        steps: [
          ["Node", "Return `null` from `eth_getTransactionReceipt(hash)`.", "null"],
          [
            "Program",
            "Return `Option.none()` without polling. The node may not know the hash.",
            "Option.none()",
          ],
        ],
      },
      {
        label: "Included",
        summary: "Read a successful receipt for an included transaction.",
        demo: {
          api: "Tx.receipt(hash)",
          moves: [
            ["Node", "0xa1…7e", "Receipt", "#105 ✓"],
            ["decode", "#105 ✓", "Option", "Some"],
          ],
        },
        names: ["Mined", "Receipt"],
        steps: [
          [
            "Node",
            "Return a successful receipt. The chain has the block of the receipt.",
            "Successful receipt",
          ],
          [
            "Program",
            "Return `Option.some(receipt)` without watching new blocks.",
            "Option.some(receipt)",
          ],
        ],
      },
      {
        label: "Reverted",
        summary: "Replay a failed transaction to explain the revert.",
        demo: {
          api: "Tx.receipt(hash, { errors })",
          moves: [
            ["Node", "0xa1…7e", "Receipt", "#105 ✕", true],
            ["Node", "replay ×2", "Revert", "0x08c3…", true],
            ["decode", "0x08c3…", "Error", "TxReverted", true],
          ],
        },
        names: ["Revert", "Replay", "Reason"],
        steps: [
          ["Node", "Return a receipt with a reverted status.", "Reverted receipt"],
          [
            "Transport",
            "Run the transaction again with `eth_call`, on the state before its block and on the state after it.",
            "Replay eth_call",
          ],
          [
            "Program",
            "Fail with `TxReverted` rather than returning a successful receipt.",
            "TxReverted",
          ],
        ],
      },
    ],
  },
  "reference/tx/send": {
    question: "What happens between a single call and its receipt?",
    paths: [
      {
        label: "Local key",
        summary: "Prepare and sign locally, broadcast the signed bytes and wait for inclusion.",
        demo: {
          api: "Tx.send → Signer.privateKey",
          moves: [
            ["Node", "prepare tx", "Nonce", "7"],
            ["sign", "nonce 7", "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "Payment", "0x9f…1a"],
            ["Node", "0x9f…1a", "Payment", "Mined #105"],
          ],
        },
        names: ["Prepare", "Sign", "Submit", "Wait"],
        steps: [
          [
            "Node",
            "Supply fees, gas estimate and the initial pending nonce when needed.",
            "Fees · gas · nonce",
          ],
          ["Program", "Sign the prepared transaction locally.", "Sign locally"],
          ["Node", "Accept `eth_sendRawTransaction` and return a hash.", "eth_sendRawTransaction"],
          [
            "Program",
            "Wait for a successful receipt, following new heads if necessary.",
            "Wait for receipt",
          ],
        ],
      },
      {
        label: "Wallet",
        summary: "Ask the connected wallet to submit the transaction and wait for its receipt.",
        demo: {
          api: "Tx.send → Signer.wallet",
          moves: [
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["Wallet", "send 1 USDC", "Hash", "0x9f…1a"],
            ["Node", "0x9f…1a", "Receipt", "#105"],
            ["decode", "status 0x1", "Receipt", "Success"],
          ],
        },
        names: ["Chain", "Submit", "Mined", "Receipt"],
        steps: [
          ["Wallet", "Check the connected chain before the prompt.", "Check chain"],
          [
            "Wallet",
            "Approve and submit with `eth_sendTransaction`. Return the hash.",
            "eth_sendTransaction",
          ],
          [
            "Node",
            "Answer `eth_getTransactionReceipt` for that hash once included.",
            "Mined receipt",
          ],
          ["Program", "Return the successful receipt, not the hash.", "Return receipt"],
        ],
      },
    ],
  },
  "reference/tx/send-once": {
    question: "How does a second call know that the first one paid?",
    paths: [
      {
        label: "The first call",
        summary: "Write before the signer is asked, and write its answer before the wait.",
        demo: {
          api: 'Tx.sendOnce(transfer, { key: "invoice-7" })',
          moves: [
            ["Store", "invoice-7", "Kept", "asked"],
            ["Wallet", "send 25 USDC", "Hash", "0x9f…1a"],
            ["Store", "0x9f…1a", "Kept", "0x9f…1a"],
          ],
        },
        names: ["Mark", "Sign", "Keep"],
        steps: [
          [
            "Service",
            "Hold nothing under the key. `asked` is written there, in one step.",
            "Tx.Once",
          ],
          ["Wallet", "Approve and submit the payment, once. Return the hash.", "One signature"],
          [
            "Service",
            "Take what was sent in the place of `asked`. The wait for its receipt begins after that.",
            "Tx.toJson(pending)",
          ],
        ],
      },
      {
        label: "After a reload",
        summary: "Find what was sent under the key, and wait for it. Nothing is signed.",
        demo: {
          api: 'Tx.sendOnce(transfer, { key: "invoice-7" })',
          moves: [
            ["Store", "invoice-7", "Kept", "0x9f…1a"],
            ["Node", "0x9f…1a", "Receipt", "#105"],
          ],
        },
        names: ["Read", "Wait"],
        steps: [
          ["Service", "Return what the last visit sent.", "Tx.fromJson"],
          ["Node", "Return the successful receipt of the hash.", "Mined receipt"],
        ],
      },
      {
        label: "Closed too early",
        summary: "The page closed while the wallet was asking: nobody knows, so nothing is signed.",
        demo: {
          api: 'Tx.sendOnce(transfer, { key: "invoice-7" })',
          moves: [
            ["Store", "invoice-7", "Kept", "asked"],
            ["store", "Unanswered", "Error", "TxLost", true],
          ],
        },
        names: ["Read", "Stop"],
        steps: [
          ["Service", "Return `asked`: no answer of the wallet was kept.", "Tx.Once"],
          [
            "Program",
            "Fail with `TxLost`. A person looks in the wallet, and `Tx.forget` frees the key.",
            "TxLost",
          ],
        ],
      },
    ],
  },
  "reference/tx/estimate": {
    question: "How is the cost known before anything is sent?",
    paths: [
      {
        label: "It can pay",
        summary: "One measure of the gas, times the fees of the latest block.",
        demo: {
          api: "Tx.estimate(transfer, { from })",
          moves: [
            ["Node", "estimateGas", "Gas", "52_000"],
            ["Node", "fees", "Price", "12 gwei"],
            ["pack", ["52_000", "12 gwei"], "Fee", "0.0006"],
          ],
        },
        names: ["Gas", "Fees", "Cost"],
        steps: [
          ["Node", "Measure the transfer from `from` with `eth_estimateGas`.", "eth_estimateGas"],
          [
            "Node",
            "Read the base fee of the latest block, and the tip the node suggests.",
            "Base fee and tip",
          ],
          [
            "Program",
            "`fee` is the gas at that price. `maxFee` is the gas at the cap in `fields`.",
            "fee, maxFee, fields",
          ],
        ],
      },
      {
        label: "It cannot pay",
        summary: "Asked again with a pretended balance, the node still says the cost.",
        demo: {
          api: "Tx.estimate(transfer, { from })",
          moves: [
            ["Node", "estimateGas", "Gas", "No funds", true],
            ["Node", "+ balance", "Gas", "52_000"],
            ["pack", ["52_000", "12 gwei"], "Fee", "0.0006"],
          ],
        },
        names: ["Refused", "Override", "Cost"],
        steps: [
          [
            "Node",
            "The account is short of ether, and the node refuses to measure.",
            "insufficient funds",
          ],
          [
            "Node",
            "The same request once more, with a balance that pays anything as a state override.",
            "State override",
          ],
          [
            "Program",
            "The cost, for a label that says what is missing. Nothing changed on chain.",
            "fee, maxFee, fields",
          ],
        ],
      },
      {
        label: "Several calls",
        summary: "Each call is measured after the ones before it.",
        demo: {
          api: "Tx.estimate([approve, deposit])",
          moves: [
            ["queue", ["approve", "deposit"], "Calls", "2"],
            ["Node", "simulate × 2", "Gas", "46k, 120k"],
            ["pack", ["46k", "120k"], "Fee", "0.0020"],
          ],
        },
        names: ["Calls", "Simulate", "Cost"],
        steps: [
          ["Program", "The deposit needs the approval, which no block holds.", "approve, deposit"],
          [
            "Node",
            "`eth_simulateV1` runs both in order, each as its own transaction.",
            "eth_simulateV1",
          ],
          [
            "Program",
            "The cost of both together, and one set of `fields` per call.",
            "fee, maxFee, fields",
          ],
        ],
      },
    ],
  },
  "reference/tx/simulate": {
    question: "How can a write be tried without sending it?",
    paths: [
      {
        label: "One call",
        summary: "Preview one call without signing or broadcasting.",
        demo: {
          api: "Tx.simulate(call, { from: user })",
          moves: [
            ["pack", ["deposit 100", "Alice"], "Sender", "Alice"],
            ["Node", "eth_call", "Reply", "0x00…5a"],
            ["decode", "0x00…5a", "Shares", "90n"],
          ],
        },
        names: ["Encode", "Call", "Result"],
        steps: [
          ["Program", "Encode the call with the sender’s address.", "Encode calldata"],
          ["Node", "Execute `eth_call` from that address at the chosen block.", "eth_call"],
          [
            "Program",
            "Decode the simulated result. Nothing was signed or broadcast.",
            "Simulation result",
          ],
        ],
      },
      {
        label: "Several calls",
        summary: "Simulate dependent calls together using temporary code.",
        demo: {
          api: "Tx.simulate(calls, { from: user })",
          moves: [
            ["Node", "getCode(user)", "Code", "0x"],
            ["pack", ["approve", "deposit"], "Calls", "2"],
            ["Node", "eth_call", "Result", "0x01…5a"],
            ["decode", "0x01…5a", "Result", "[true,90n]"],
          ],
        },
        names: ["Code", "Override", "Call", "Results"],
        steps: [
          [
            "Node",
            "For ordinary calls, check the sender with `eth_getCode`. Here it has no code.",
            "eth_getCode",
          ],
          [
            "Program",
            "Pack the calls in order and put the executor at the sender via a temporary override.",
            "Temporary override",
          ],
          [
            "Node",
            "Run the sequence in one `eth_call`, stopping on the first failure.",
            "1 × eth_call",
          ],
          [
            "Program",
            "Unpack the results. The simulated state changes do not persist.",
            "Simulation results",
          ],
        ],
      },
      {
        label: "Sender has code",
        summary: "Use the node’s simulator to preserve the sender’s existing code.",
        demo: {
          api: "Tx.simulate → eth_simulateV1",
          moves: [
            ["Node", "getCode(user)", "Code", "0x60…80"],
            ["Node", "simulate × 2", "Calls", "2"],
            ["decode", "0x01…5a", "Result", "[true,90n]"],
          ],
        },
        names: ["Code", "Simulate", "Decode"],
        steps: [
          [
            "Node",
            "Return existing code for the sender. The executor must not replace it.",
            "Existing code",
          ],
          [
            "Transport",
            "Request `eth_simulateV1` with the calls in the same simulated block.",
            "eth_simulateV1",
          ],
          [
            "Program",
            "Read the simulated outcomes, or fail with `TxUnsupported` if unavailable.",
            "Results or error",
          ],
        ],
      },
    ],
  },
  "reference/tx/simulate-blocks": {
    question: "What does a call give in a month?",
    paths: [
      {
        label: "Two blocks",
        summary: "One request runs a call now, and another one a month later.",
        demo: {
          api: "Tx.simulateBlocks([today, later], { from: user })",
          moves: [
            ["pack", ["deposit", "maxWithdraw"], "Blocks", "2"],
            ["Node", "simulate × 2", "Reply", "2 blocks"],
            ["decode", "2 blocks", "Results", "[90n], [101n]"],
          ],
        },
        names: ["Encode", "Simulate", "Results"],
        steps: [
          ["Program", "Encode the calls of both blocks, with the time of the second.", "2 blocks"],
          ["Node", "Run the second block on the state that the first one left.", "eth_simulateV1"],
          ["Program", "Decode the results of each block. Nothing was sent.", "Results"],
        ],
      },
      {
        label: "One reverts",
        summary: "The failure says which call it was, and why.",
        demo: {
          api: "Tx.simulateBlocks([today, later], { from: user })",
          moves: [
            ["pack", ["deposit", "redeem"], "Blocks", "2"],
            ["Node", "simulate × 2", "Reply", "0x08c3…"],
            ["decode", "0x08c3…", "Failure", "call 1"],
          ],
        },
        names: ["Encode", "Simulate", "Failure"],
        steps: [
          ["Program", "Encode the calls of both blocks.", "2 blocks"],
          ["Node", "Run them. The call of the second block reverts.", "eth_simulateV1"],
          ["Program", "Fail with its place among the calls of all the blocks.", "Tx.Reverted"],
        ],
      },
    ],
  },
  "reference/tx/preview": {
    question: "What do the calls give and take?",
    paths: [
      {
        label: "Tokens called",
        summary: "Read both tokens before and after a deposit, in one request.",
        demo: {
          api: "Tx.preview([approve, deposit], { from: user })",
          moves: [
            ["pack", ["approve", "deposit"], "Outcomes", "4 calls"],
            ["Node", "eth_simulateV1", "Outcomes", "4 answers"],
            ["decode", "250 → 150", "USDC", "−100"],
            ["decode", "0 → 86.9", "Shares", "+86.9"],
          ],
        },
        names: ["Pack", "Simulate", "Given", "Got"],
        steps: [
          [
            "Program",
            "Put the same read before the calls and after them, sent from the zero address.",
            "read · calls · read",
          ],
          [
            "Node",
            "Run them in order in one made-up block. The two targets are read at once.",
            "1 × eth_simulateV1",
          ],
          ["Program", "Subtract the two balances of USDC. The user gives 100.", "−100 USDC"],
          [
            "Program",
            "Subtract the two balances of the vault. Nothing was signed or sent.",
            "+86.9 shares",
          ],
        ],
      },
      {
        label: "Found in events",
        summary: "Ask again when an event names a token that was not read.",
        demo: {
          api: "Tx.preview(deposit, { from: user })",
          moves: [
            ["Node", "eth_simulateV1", "Events", "USDC"],
            ["queue", ["vault", "USDC"], "To read", "2"],
            ["Node", "eth_simulateV1", "Changes", "0x01…5a"],
            ["decode", "both reads", "Changes", "2"],
          ],
        },
        names: ["Simulate", "Find", "Again", "Changes"],
        steps: [
          [
            "Node",
            "The deposit alone is called. Its `Transfer` event says that USDC moved too.",
            "eth_simulateV1",
          ],
          ["Program", "Add USDC to what is read. Named in `tokens`, it was there.", "vault · USDC"],
          ["Node", "Run the same block with both tokens read.", "eth_simulateV1"],
          ["Program", "Give what changed. There is no third request.", "2 changes"],
        ],
      },
      {
        label: "Cannot be read",
        summary: "Say which token moved when its balance does not answer.",
        demo: {
          api: "Tx.preview(calls, { from: user })",
          moves: [
            ["Node", "eth_simulateV1", "Events", "2 tokens"],
            ["Node", "eth_simulateV1", "Balance", "Reverted", true],
            ["decode", "both reads", "Unread", "1 token"],
          ],
        },
        names: ["Simulate", "Read", "Unread"],
        steps: [
          ["Node", "The events of the calls name two tokens for the account.", "2 tokens"],
          [
            "Node",
            "One `balanceOf` reverts. Each read has its own gas, so the other one answers.",
            "1 of 2 read",
          ],
          [
            "Program",
            "Give the change that is known, and the address of the other in `unread`.",
            "changes · unread",
          ],
        ],
      },
    ],
  },
  "reference/tx/submit": {
    question: "What does the wallet return before inclusion?",
    paths: [
      {
        label: "One call",
        summary: "Submit a single wallet call and keep its hash for later.",
        demo: {
          api: "Tx.submit → transfer(to, 1_000_000n)",
          moves: [
            ["pack", ["Bob", "1000000n"], "Data", "0xa905…4240"],
            ["Wallet", "0xa905…4240", "Hash", "0x9f…1a"],
            ["store", "0x9f…1a", "Status", "Pending"],
          ],
        },
        names: ["Encode", "Submit", "Hash"],
        steps: [
          ["Program", "Encode the call in the planned step.", "Encode calldata"],
          [
            "Wallet",
            "Check `eth_chainId` and submit with `eth_sendTransaction`.",
            "eth_sendTransaction",
          ],
          ["Program", "Keep the transaction hash for `Tx.wait`.", "Transaction hash"],
        ],
      },
      {
        label: "Wallet batch",
        summary: "Submit a group of wallet calls and keep the batch ID.",
        demo: {
          api: "Tx.submit(step)",
          moves: [
            ["pack", ["approve", "deposit"], "Calls", "2"],
            ["Wallet", "sendCalls", "Batch", "0x7"],
            ["store", "0x7", "Pending", "ID 0x7"],
          ],
        },
        names: ["Encode", "Submit", "Handle"],
        steps: [
          ["Program", "Encode the calls of a single multi-call step.", "Encode batch"],
          ["Wallet", "Check the chain and accept `wallet_sendCalls`.", "wallet_sendCalls"],
          ["Program", "Keep the batch handle. Only this wallet knows its status.", "Batch handle"],
        ],
      },
    ],
  },
  "reference/tx/speed-up": {
    question: "Two transactions at one nonce: which one is mined?",
    paths: [
      {
        label: "Speed up",
        summary: "Send the same call again with more fees. The wait gives its receipt.",
        demo: {
          api: "Tx.speedUp(pending)",
          moves: [
            ["Node", "fees", "Price", "10 gwei"],
            ["sign", "nonce 7", "Hash", "0xc2…5d"],
            ["Node", "0xc2…5d", "Hash", "Accepted"],
            ["Node", "0xc2…5d", "Receipt", "#104"],
          ],
        },
        names: ["Fees", "Sign", "Send", "Receipt"],
        steps: [
          [
            "Node",
            "Return the fees it suggests now. A raise is an eighth, or these when they are higher.",
            "Fees of now",
          ],
          [
            "Signer",
            "Sign the same call at the same nonce, with the same gas and more fees.",
            "Nonce 7 again",
          ],
          ["Node", "Put it in the place of the first transaction, in its pool.", "Replaced"],
          ["Node", "Return its receipt. `Tx.wait` gives it.", "Mined receipt"],
        ],
      },
      {
        label: "Cancel in time",
        summary: "Nothing takes the nonce of the payment, which can never be mined after that.",
        demo: {
          api: "Tx.cancel(pending)",
          moves: [
            ["sign", ["to: me", "value: 0"], "Cancel", "0xe7…30"],
            ["Node", "0xe7…30", "Cancel", "Accepted"],
            ["Node", "0xe7…30", "Mined", "#104"],
            ["decode", "0xe7…30", "Payment", "Dropped"],
          ],
        },
        names: ["Sign", "Send", "Mined", "Dropped"],
        steps: [
          [
            "Signer",
            "Sign an empty transaction to the account itself, at the nonce of the payment.",
            "Empty transaction",
          ],
          ["Node", "Put it in the place of the payment, in its pool.", "Replaced"],
          ["Node", "Say that this one is in a block. It took the nonce.", "Nonce taken"],
          [
            "Program",
            "`Tx.wait` fails with `TxDropped`, reason `Cancelled`. Nothing was paid.",
            "Cancelled",
          ],
        ],
      },
      {
        label: "Too late",
        summary: "A block took the payment first. The wait gives its receipt.",
        demo: {
          api: "Tx.wait(yield* Tx.cancel(pending))",
          moves: [
            ["Node", "0xe7…30", "Cancel", "Accepted"],
            ["Node", "0xe7…30", "Mined", "No"],
            ["Node", "0x9f…1a", "Mined", "#104"],
            ["decode", "#104", "Payment", "Paid"],
          ],
        },
        names: ["Send", "Lookup", "Mined", "Paid"],
        steps: [
          [
            "Node",
            "Accept the cancellation. Another node has put the payment in a block already.",
            "Cancellation sent",
          ],
          ["Node", "Say that the cancellation is in no block.", "Not mined"],
          ["Node", "Return the receipt of the payment.", "Mined receipt"],
          [
            "Program",
            "`Tx.wait` gives that receipt: the payment was made, and the cancellation did nothing.",
            "Paid",
          ],
        ],
      },
    ],
  },
  "reference/tx/wait": {
    question: "Does waiting always require a new block?",
    paths: [
      {
        label: "Already included",
        summary: "Finish on the first successful receipt check.",
        demo: {
          api: "Tx.wait(pending)",
          moves: [
            ["Node", "0x9f…1a", "Receipt", "#105"],
            ["test", ["depth 1", "need 1"], "Depth", "1"],
            ["store", "#105", "Watch", "Off"],
          ],
        },
        names: ["Mined", "Depth", "Return"],
        steps: [
          [
            "Node",
            "Return a successful receipt on the first `eth_getTransactionReceipt` request.",
            "Successful receipt",
          ],
          [
            "Program",
            "The default depth is one confirmation. The chain has the block of the receipt.",
            "1 confirmation",
          ],
          ["Program", "Return the receipt without starting `Block.watch`.", "Return receipt"],
        ],
      },
      {
        label: "Pending hash",
        summary: "Watch new blocks while the transaction is pending and check confirmation depth.",
        demo: {
          api: "Tx.wait(pending, { confirmations: 6 })",
          moves: [
            ["Node", "0x9f…1a", "Receipt", "null"],
            ["chain", ["103", "104", "105"], "Head", "105"],
            ["Node", "0x9f…1a", "Receipt", "#105"],
            ["chain", ["105", "…", "110"], "Depth", "6"],
          ],
        },
        names: ["Pending", "Watch", "Mined", "Depth"],
        steps: [
          ["Node", "Return no receipt for the hash yet.", "No receipt"],
          [
            "Program",
            "Join the transport’s shared `Block.watch` and reuse the initial check at the first head unless new evidence arrives.",
            "Block.watch",
          ],
          [
            "Node",
            "On a later head, return the successful receipt for this transaction.",
            "Mined receipt",
          ],
          ["Program", "Check the requested depth before returning the receipt.", "Check depth"],
        ],
      },
      {
        label: "Sped up",
        summary: "Find the same call under another hash, and give its receipt.",
        demo: {
          api: "Tx.wait(pending)",
          moves: [
            ["Node", "0x9f…1a", "Receipt", "null"],
            ["Node", "count", "Nonce 7", "Taken"],
            ["Node", "block 104", "Taker", "0xc2…5d"],
            ["Node", "0xc2…5d", "Receipt", "#104"],
          ],
        },
        names: ["Pending", "Nonce", "Taker", "Receipt"],
        steps: [
          [
            "Node",
            "Return no receipt: the wallet sent the call again with more fees.",
            "No receipt",
          ],
          [
            "Node",
            "`eth_getTransactionCount` is past the nonce, at two heads and for 10 seconds.",
            "Nonce taken",
          ],
          [
            "Node",
            "Return the block that took the nonce. It holds the same call under another hash.",
            "Same call",
          ],
          ["Node", "Return the receipt of the new hash. The wait gives it.", "Mined receipt"],
        ],
      },
      {
        label: "Another call",
        summary: "Another call took the nonce: this one is over, and can be signed again.",
        demo: {
          api: "Tx.wait(pending)",
          moves: [
            ["Node", "0x9f…1a", "Receipt", "null"],
            ["Node", "count", "Nonce 7", "Taken"],
            ["Node", "block 104", "Taker", "0xe7…30"],
            ["test", ["call A", "call B"], "Receipt", "TxDropped", true],
          ],
        },
        names: ["Pending", "Nonce", "Taker", "Dropped"],
        steps: [
          ["Node", "Return no receipt for the hash.", "No receipt"],
          [
            "Node",
            "`eth_getTransactionCount` is past the nonce, at two heads and for 10 seconds.",
            "Nonce taken",
          ],
          ["Node", "Return the block that took the nonce. It holds another call.", "Another call"],
          [
            "Program",
            "Once that one is deep enough, fail with `TxDropped` and its hash in `replacedBy`.",
            "TxDropped",
          ],
        ],
      },
      {
        label: "Batch handle",
        summary: "Resolve the wallet’s batch ID to receipts and wait for the required depth.",
        demo: {
          api: "Tx.wait(handle)",
          moves: [
            ["Wallet", "status 0x7", "Batch", "Pending"],
            ["chain", ["103", "104", "105"], "Head", "105"],
            ["Wallet", "status 0x7", "Batch", "Mined #105"],
            ["test", ["depth 1", "need 1"], "Receipt", "Success"],
          ],
        },
        names: ["Poll", "Watch", "Receipts", "Depth"],
        steps: [
          ["Wallet", "Look up the batch ID with `wallet_getCallsStatus`.", "wallet_getCallsStatus"],
          ["Program", "While the batch is pending, check again at new heads.", "Wait for head"],
          ["Wallet", "Report the completed batch with its transaction receipts.", "Batch receipts"],
          ["Program", "Check the outcomes and confirmation depth before returning.", "Check depth"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
