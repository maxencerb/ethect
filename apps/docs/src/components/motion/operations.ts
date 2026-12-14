import type { Trace } from "./trace.ts";

export const operations = {
  "reference/call": {
    question: "When does a call become a request?",
    paths: [
      {
        label: "Contract read",
        names: ["Describe", "Encode", "Call", "Decode"],
        steps: [
          ["Program", "Build `{ to, data }`. Nothing leaves the program.", "{ to, data }"],
          ["Program", "Run `Call.read` to encode the selector and arguments.", "Encode calldata"],
          ["Node", "Execute this single read with `eth_call`.", "eth_call"],
          ["Program", "Decode the return value or the function’s revert data.", "Decode result"],
        ],
      },
      {
        label: "With a block number",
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
            "Decode all three results in input order. No further RPC.",
            "3 ordered results",
          ],
        ],
      },
      {
        label: "batch: false",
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
        names: ["Group", "Dedupe", "Batch", "Restore"],
        steps: [
          [
            "Program",
            "Collect compatible reads on one transport at one block for a microtask, or the configured window.",
            "Group reads",
          ],
          [
            "Program",
            "Remove duplicates and split at the call or byte limit. These reads fit in one piece.",
            "Deduplicate",
          ],
          [
            "Node",
            "Tier 1: execute `aggregate3` with one `eth_call` to the deployed contract.",
            "1 · aggregate3",
          ],
          [
            "Program",
            "Match each success or revert to its original position, including duplicates.",
            "Restore order",
          ],
        ],
      },
      {
        label: "Singleton",
        names: ["Read", "Bypass", "Direct"],
        steps: [
          ["Program", "The grouping window closes with just one contract read.", "1 read"],
          [
            "Transport",
            "Skip Multicall3. Use the direct request for this call.",
            "Skip aggregation",
          ],
          ["Node", "Run `eth_call` at the target contract itself.", "Direct eth_call"],
        ],
      },
      {
        label: "No deployment",
        names: ["Empty", "Height", "Override", "Result"],
        steps: [
          ["Node", "Tier 1: `eth_call` at this block number returns `0x`.", "1 · Empty response"],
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
            "Keep the results and remember override support for this transport.",
            "Override supported",
          ],
        ],
      },
      {
        label: "Override ignored",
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
          ["Node", "Tier 3: run each read directly at that number.", "3 · Direct reads"],
        ],
      },
      {
        label: "Override error",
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
        names: ["Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Encode the selector and arguments. This read has no neighbours.",
            "Encode calldata",
          ],
          ["Node", 'Execute `eth_call({ to, data }, "latest")`. Return the bytes.', "eth_call"],
          ["Program", "Decode those bytes with the function’s return type.", "Decode bytes"],
        ],
      },
      {
        label: "Revert",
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
    ],
  },
  "reference/call/reader": {
    question: "Which RPC does `Call.direct` use?",
    paths: [
      {
        label: "Contract",
        names: ["Describe", "Call", "Bytes"],
        steps: [
          ["Program", "Give the reader the encoded `to` and `data` fields.", "{ to, data }"],
          ["Transport", "Pass the block and any overrides to a single `eth_call`.", "eth_call"],
          ["Node", "Return the call’s bytes, or revert data. No aggregation.", "Return bytes"],
        ],
      },
      {
        label: "Balance",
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
        names: ["Describe", "Read", "Height"],
        steps: [
          ["Program", "Read `Call.blockNumber` on its own at `latest`.", "Call.blockNumber"],
          ["Node", "Answer `eth_blockNumber` with the current height.", "eth_blockNumber"],
          ["Program", "Keep this number as `head`. A later request may see a new block.", "head"],
        ],
      },
      {
        label: "In the portfolio",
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
  "reference/call/with-block": {
    question: "Which block wins when a read has its own option?",
    paths: [
      {
        label: "Inherited block",
        names: ["Set", "Inherit", "Read"],
        steps: [
          ["Program", "Set `19_000_000n` with `Call.withBlock`. No RPC.", "19_000_000n"],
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
        names: ["Set", "Override", "Read"],
        steps: [
          ["Program", "Set the same default for two balance reads.", "19_000_000n"],
          [
            "Program",
            "The second read specifies `block: 18_000_000n`. Its option wins.",
            "Override block",
          ],
          ["Node", "Read at 19,000,000 first, then at 18,000,000.", "19M → 18M"],
        ],
      },
    ],
  },
  "reference/tx": {
    question: "Which part of a send confirms inclusion?",
    paths: [
      {
        label: "One wallet call",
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
  "reference/tx/plan": {
    question: "How many steps will the signer need?",
    paths: [
      {
        label: "Atomic wallet",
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
  "reference/tx/receipt": {
    question: "What does one receipt check tell you?",
    paths: [
      {
        label: "No receipt",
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
        names: ["Mined", "Receipt"],
        steps: [
          ["Node", "Return a receipt with a successful status.", "Successful receipt"],
          [
            "Program",
            "Return `Option.some(receipt)` without watching new blocks.",
            "Option.some(receipt)",
          ],
        ],
      },
      {
        label: "Reverted",
        names: ["Revert", "Replay", "Reason"],
        steps: [
          ["Node", "Return a receipt with a reverted status.", "Reverted receipt"],
          [
            "Transport",
            "Look up the transaction and try `eth_call` at the preceding block to recover the reason.",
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
  "reference/tx/simulate": {
    question: "How can a write be tried without sending it?",
    paths: [
      {
        label: "One call",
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
  "reference/tx/submit": {
    question: "What does the wallet return before inclusion?",
    paths: [
      {
        label: "One call",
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
        names: ["Encode", "Submit", "Handle"],
        steps: [
          ["Program", "Encode the calls of a single multi-call step.", "Encode batch"],
          ["Wallet", "Check the chain and accept `wallet_sendCalls`.", "wallet_sendCalls"],
          ["Program", "Keep the batch handle. Only this wallet knows its status.", "Batch handle"],
        ],
      },
    ],
  },
  "reference/tx/wait": {
    question: "Does waiting always require a new block?",
    paths: [
      {
        label: "Already included",
        names: ["Mined", "Depth", "Return"],
        steps: [
          [
            "Node",
            "Return a successful receipt on the first `eth_getTransactionReceipt` request.",
            "Successful receipt",
          ],
          [
            "Program",
            "The default depth is one confirmation. The receipt already proves it.",
            "1 confirmation",
          ],
          ["Program", "Return the receipt without starting `Block.watch`.", "Return receipt"],
        ],
      },
      {
        label: "Pending hash",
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
        label: "Batch handle",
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
