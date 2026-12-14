import type { Trace } from "./trace.ts";

export const guides = {
  "guides/amounts": {
    question: "How does `pay` turn text into a USDC transfer?",
    paths: [
      {
        label: "1.5 USDC",
        names: ["Read", "Scale", "Send", "Format"],
        steps: [
          [
            "Node",
            "One Multicall3 read gives 6 decimals and a balance of `1500000n`.",
            "Multicall3",
          ],
          ["Program", '`parse` scales `"1.5"` to `1500000n` locally.', "1.5 → 1500000n"],
          [
            "Program",
            "The balance covers it, so `Tx.send` sends the transfer and waits.",
            "Tx.send",
          ],
          [
            "Program",
            "Use `show` to report `1.5` and the receipt’s block number.",
            "Show 1.5 USDC",
          ],
        ],
      },
      {
        label: "Too many digits",
        names: ["Read", "Check", "Reject"],
        steps: [
          ["Node", "`Call.all` reads the balance and USDC’s 6 decimals.", "Balance · decimals"],
          [
            "Program",
            '`"1.123456789"` still has 9 decimal places after `BigDecimal.normalize`.',
            "9 decimal places",
          ],
          [
            "Program",
            "`parse` returns `undefined`. Nothing is rounded or sent.",
            "Amount rejected",
          ],
        ],
      },
    ],
  },
  "guides/contracts": {
    family: "contract",
    question: "Which parts of a balance read or transfer reach the node?",
    paths: [
      {
        label: "Read",
        names: ["Describe", "Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "`Erc20.balanceOf(me)` describes a function and its argument locally.",
            "balanceOf(me)",
          ],
          [
            "Program",
            "`Call.read` encodes the selector `0x70a08231` and the padded address `me` for `TOKEN`.",
            "Encode calldata",
          ],
          [
            "Node",
            "`eth_call` runs `balanceOf` at the latest block and returns a 32-byte `uint256`.",
            "eth_call",
          ],
          [
            "Program",
            "Decode the bytes into `balance`, a `bigint` in token units.",
            "balance: bigint",
          ],
        ],
      },
      {
        label: "Send",
        names: ["Encode", "Prepare", "Sign", "Submit", "Decode"],
        steps: [
          [
            "Program",
            "`Tx.send` encodes `Erc20.transfer(TO, balance / 2n)` locally. The first four bytes are `0xa9059cbb`.",
            "transfer(…)",
          ],
          ["Node", "Supply fees, estimate gas and return the pending nonce.", "Fees · gas · nonce"],
          [
            "Program",
            "`Signer.privateKey` signs locally. A wallet signer would ask the wallet.",
            "Sign locally",
          ],
          [
            "Node",
            "The node returns a hash on submission. `Tx.send` waits for the receipt, which is available only once mined.",
            "Hash → receipt",
          ],
          [
            "Program",
            "`Ev.decode` reads `Transfer` from `receipt.logs` without a request.",
            "Decode Transfer",
          ],
        ],
      },
    ],
  },
  "guides/effect-essentials": {
    question: "When does `pay` actually run?",
    paths: [
      {
        label: "Success",
        names: ["Describe", "Run", "Read", "Wait", "Return"],
        steps: [
          [
            "Program",
            "`pay(1_000_000n)` and `Effect.provide(Script)` describe work only.",
            "pay(1_000_000n)",
          ],
          [
            "Program",
            "`Effect.runPromise` starts it and builds the signer and transport.",
            "Effect.runPromise",
          ],
          [
            "Node",
            "`eth_call` reads the signer’s USDC balance before the transfer.",
            "USDC balance",
          ],
          ["Program", "`yield* Tx.send` waits for the transfer’s receipt.", "Wait for receipt"],
          [
            "Program",
            "Return the block number and the earlier balance in one message.",
            "Block · balance",
          ],
        ],
      },
      {
        label: "Revert",
        names: ["Send", "Estimate", "Revert", "Handle"],
        steps: [
          ["Program", "After the balance read, `pay` runs `Tx.send`.", "Tx.send"],
          ["Node", "`eth_estimateGas` finds that `transfer` would revert.", "eth_estimateGas"],
          [
            "Program",
            "The send fails with `TxReverted` before the key signs anything.",
            "TxReverted",
          ],
          [
            "Program",
            "`catchTag` turns that failure into “The token refused the transfer”.",
            "Transfer refused",
          ],
        ],
      },
    ],
  },
  "guides/errors": {
    question: "Where does the contract’s error appear?",
    paths: [
      {
        label: "Read",
        names: ["Read", "Decode", "Recover"],
        steps: [
          [
            "Node",
            "`eth_call` on `ownerOf(42n)` returns revert data for a missing token.",
            "ownerOf(42n)",
          ],
          [
            "Program",
            "The first four bytes identify `ERC721NonexistentToken`. Decode `tokenId`.",
            "ERC721NonexistentToken",
          ],
          [
            "Program",
            "`catchTag` handles that error directly and returns `undefined`.",
            "Return undefined",
          ],
        ],
      },
      {
        label: "Local key",
        names: ["Estimate", "Reason", "Handle"],
        steps: [
          [
            "Node",
            "`eth_estimateGas` finds the revert in `transferFrom(me, to, 42n)`.",
            "eth_estimateGas",
          ],
          [
            "Program",
            "`TxReverted` carries `ERC721NonexistentToken` as its `reason`.",
            "TxReverted.reason",
          ],
          [
            "Program",
            "`catchReason` returns “Token 42 does not exist”. Nothing was sent.",
            "Token 42 missing",
          ],
        ],
      },
      {
        label: "Mined revert",
        names: ["Transfer", "Receipt", "Replay", "Decode"],
        steps: [
          ["Wallet", "Send `transferFrom` and return a transaction hash.", "transferFrom(…)"],
          ["Node", "The receipt reports a revert but gives no reason.", "Reverted receipt"],
          [
            "Program",
            "Fetch the transaction and replay it with `eth_call` one block earlier.",
            "Replay eth_call",
          ],
          [
            "Program",
            "Decode the reason for `TxReverted`, or use `RevertUnknown` without data.",
            "Decode reason",
          ],
        ],
      },
    ],
  },
  "guides/errors-across": {
    question: "How does the browser recover a typed vault error from JSON?",
    paths: [
      {
        label: "Read failure",
        names: ["Read", "Revert", "Encode", "Restore", "Handle"],
        steps: [
          [
            "Node",
            "The server’s `maxDeposit(receiver)` call reverts with `EnforcedPause()`.",
            "maxDeposit(receiver)",
          ],
          [
            "Program",
            "The server decodes the revert as an `EnforcedPause` instance.",
            "EnforcedPause",
          ],
          [
            "Program",
            'The JSON codec for `ReadFailure` writes `{"_tag":"EnforcedPause"}`.',
            "Encode _tag",
          ],
          [
            "Program",
            "The browser checks the tag and fields to rebuild the instance.",
            "Rebuild error",
          ],
          ["Program", "`catchTag` returns “The vault is paused”.", "Vault paused"],
        ],
      },
      {
        label: "Send failure",
        names: ["Errors", "Schema", "Encode", "Restore"],
        steps: [
          [
            "Program",
            "`Err.of(calls)` lists the errors declared for the deposit.",
            "Err.of(calls)",
          ],
          [
            "Program",
            "Pass their schemas to `Tx.Reverted.schema` on both sides.",
            "Tx.Reverted.schema",
          ],
          [
            "Program",
            "Encode `TxReverted` with the `EnforcedPause` tag inside `reason`.",
            "Encode reason",
          ],
          [
            "Program",
            "Decoding restores `reason` as an instance of `EnforcedPause`.",
            "Restore EnforcedPause",
          ],
        ],
      },
    ],
  },
  "guides/events": {
    family: "guide",
    question: "Where do the vault’s `Deposit` events come from?",
    paths: [
      {
        label: "History",
        names: ["Head", "Range", "Fetch", "Decode"],
        steps: [
          ["Node", "`eth_blockNumber` gives `head`.", "eth_blockNumber"],
          [
            "Program",
            "`Ev.logs` selects the vault and `Deposit` topic from `head - 1000n`.",
            "head − 1000",
          ],
          [
            "Node",
            "`eth_getLogs` returns matching logs, in smaller ranges if needed.",
            "eth_getLogs",
          ],
          ["Program", "Decode the logs into `past`, one array in chain order.", "Ordered deposits"],
        ],
      },
      {
        label: "Receipt",
        names: ["Hash", "Receipt", "Decode", "Fields"],
        steps: [
          [
            "Program",
            "If `past` has a last deposit, pass its transaction hash to `Tx.wait`.",
            "Last deposit hash",
          ],
          [
            "Node",
            "`eth_getTransactionReceipt` returns the mined transaction’s logs.",
            "Receipt logs",
          ],
          [
            "Program",
            "`Ev.decode` reads `Deposit` and `Transfer` locally in log order.",
            "Deposit · Transfer",
          ],
          [
            "Program",
            "Use `_tag` to read `assets` on a deposit or `value` on a transfer.",
            "assets or value",
          ],
        ],
      },
      {
        label: "HTTP poll",
        names: ["Start", "Filter", "Backfill", "Poll"],
        steps: [
          ["Program", "`Ev.watch` reads the head and starts at the next block.", "Next block"],
          ["Node", "`eth_newFilter` installs a filter for the vault’s deposits.", "eth_newFilter"],
          [
            "Program",
            "Read the head again and use `eth_getLogs` to cover the gap.",
            "Backfill logs",
          ],
          [
            "Program",
            "Poll `eth_getFilterChanges` on new blocks and skip duplicate logs.",
            "eth_getFilterChanges",
          ],
        ],
      },
      {
        label: "Subscribe",
        names: ["Start", "Listen", "Backfill", "Deliver"],
        steps: [
          ["Program", "`Ev.watch` reads the head and starts at the next block.", "Next block"],
          [
            "Node",
            '`eth_subscribe("logs", …)` starts pushing deposits over WebSocket.',
            'eth_subscribe("logs")',
          ],
          [
            "Program",
            "Read the head and backfill with `eth_getLogs` while pushes wait.",
            "Backfill logs",
          ],
          [
            "Program",
            "Deliver the backfill first, then decode new pushes without repeats.",
            "Queued pushes",
          ],
        ],
      },
    ],
  },
  "guides/fast-sending": {
    question: "Why can the bot submit with just one request per new block?",
    paths: [
      {
        label: "First block",
        names: ["Chain", "Watch", "Nonce", "Sign", "Hash"],
        steps: [
          ["Transport", "Check mainnet’s chain ID when the WebSocket layer starts.", "eth_chainId"],
          [
            "Program",
            "`Block.watch` subscribes to `newHeads`, then reads the latest block.",
            "Subscribe newHeads",
          ],
          ["Node", "Give the signer its starting nonce from the pending count.", "Pending nonce"],
          [
            "Signer",
            "Sign `set(head.number)` locally with the supplied gas and fees.",
            "Sign set(head.number)",
          ],
          [
            "Node",
            "Accept the signed bytes. `Tx.submit` returns without a receipt.",
            "Submission hash",
          ],
        ],
      },
      {
        label: "Next block",
        names: ["Head", "Build", "Sign", "Send"],
        steps: [
          ["Node", "Push the next head over the open WebSocket.", "New head"],
          [
            "Program",
            "Build `set(head.number)` with `gas: 60_000n` and both fee fields.",
            "set(head.number)",
          ],
          ["Signer", "Take the next nonce locally and sign without estimates.", "Sign next nonce"],
          [
            "Node",
            "`eth_sendRawTransaction` is the only request for this submission.",
            "eth_sendRawTransaction",
          ],
        ],
      },
    ],
  },
  "guides/indexer": {
    question: "Which block should the indexer read next?",
    paths: [
      {
        label: "64 confirmations",
        names: ["Cursor", "Depth", "Fetch", "Save"],
        steps: [
          [
            "Program",
            "Start `Ev.pages` at `store.cursor`, initially `19_000_000n`.",
            "Block 19,000,000",
          ],
          ["Program", "Stop each range at least 64 blocks behind the current head.", "Head − 64"],
          [
            "Node",
            "Return the vault’s deposit logs and the hash of the range’s last block.",
            "Logs · hash",
          ],
          [
            "Program",
            "Save the events and `page.toBlock + 1n` together, even for an empty page.",
            "Save next cursor",
          ],
        ],
      },
      {
        label: "Live reorg",
        names: ["Reorg", "Ancestor", "Trim", "Replace"],
        steps: [
          [
            "Chain",
            "A short reorg replaces blocks the fast indexer already saved.",
            "Blocks replaced",
          ],
          [
            "Program",
            "`Ev.pages` finds the common ancestor and starts again after it.",
            "Common ancestor",
          ],
          [
            "Program",
            "Keep only deposits from blocks before `page.fromBlock`.",
            "Trim old deposits",
          ],
          [
            "Program",
            "Save the replacement events, the new cursor and `page.hash`.",
            "Save replacements",
          ],
        ],
      },
      {
        label: "Restart",
        names: ["Compare", "Rewind", "Replace"],
        steps: [
          ["Node", "Return the block at `store.cursor - 1n` after a shutdown.", "Previous block"],
          [
            "Program",
            "Its hash differs from `store.hash`, so `start` rewinds 64 blocks.",
            "Rewind 64 blocks",
          ],
          [
            "Program",
            "Replace saved deposits from the first new page’s `fromBlock` onward.",
            "Replace deposits",
          ],
        ],
      },
    ],
  },
  "guides/multi-chain": {
    question: "Which chain handles each USDC read and the transfer?",
    paths: [
      {
        label: "Two balances",
        names: ["Group", "Chains", "Read", "Return"],
        steps: [
          [
            "Program",
            "Run both `balanceOf(me)` reads together, one per USDC address.",
            "Two balanceOf reads",
          ],
          [
            "Transport",
            "On first use, check each node’s `eth_chainId` and keep its transport.",
            "Check chain IDs",
          ],
          ["Node", "Mainnet and Base each run their own `eth_call`.", "eth_call × 2"],
          [
            "Program",
            "`Effect.all` returns `[held, heldOnBase]` in input order.",
            "[held, heldOnBase]",
          ],
        ],
      },
      {
        label: "Send on Base",
        names: ["Select", "Switch", "Verify", "Submit", "Receipt"],
        steps: [
          [
            "Program",
            "`Transport.on(base)` targets the transfer of `1_000_000n` units.",
            "Transport.on(base)",
          ],
          [
            "Wallet",
            "`eth_chainId` reports mainnet, so the user gets a switch prompt.",
            "Mainnet → Base",
          ],
          [
            "Signer",
            "After the switch, check that the wallet now reports chain `8453`.",
            "Verify chain 8453",
          ],
          ["Wallet", "Approve `eth_sendTransaction` and return the hash.", "eth_sendTransaction"],
          [
            "Node",
            "The Base node returns the receipt once the transaction is mined.",
            "Base receipt",
          ],
        ],
      },
      {
        label: "No switch",
        names: ["Check", "Chain", "Mismatch"],
        steps: [
          ["Program", 'Request a Base transfer with `onWrongChain: "fail"`.', "Strict chain check"],
          ["Wallet", "`eth_chainId` reports mainnet.", "Mainnet: 0x1"],
          [
            "Program",
            "Handle `ChainMismatch` with “Switch your wallet to Base”. No prompt opens.",
            "ChainMismatch",
          ],
        ],
      },
    ],
  },
  "guides/names": {
    question: "How does the recipient field turn a name into an address?",
    paths: [
      {
        label: "Mainnet",
        names: ["Name", "Resolve", "Address"],
        steps: [
          [
            "Program",
            "`Ens.address` normalises `Vitalik.ETH` to `vitalik.eth` locally.",
            "vitalik.eth",
          ],
          [
            "Node",
            "One `eth_call` asks the Universal Resolver on mainnet for the address.",
            "Universal Resolver",
          ],
          [
            "Program",
            "`recipient` unwraps `Option.some` and returns `{ found: true, address }`.",
            "Address found",
          ],
        ],
      },
      {
        label: "Gateway",
        names: ["Lookup", "Gateway", "Verify", "Address"],
        steps: [
          [
            "Node",
            "The lookup for `jesse.base.eth` reverts with `OffchainLookup`.",
            "OffchainLookup",
          ],
          [
            "Service",
            "The resolver’s gateway answers an HTTP request with record data.",
            "Gateway response",
          ],
          [
            "Node",
            "Another `eth_call` checks that answer through the Universal Resolver.",
            "Verify via eth_call",
          ],
          [
            "Program",
            "Decode the verified result before returning the address.",
            "Verified address",
          ],
        ],
      },
      {
        label: "No record",
        names: ["Empty", "Decode", "Return"],
        steps: [
          ["Node", "The resolver returns an empty address record.", "Empty record"],
          [
            "Program",
            "`Ens.address` succeeds with `Option.none()` rather than failing.",
            "Option.none()",
          ],
          [
            "Program",
            "`recipient` returns `found: false` and “This name has no address”.",
            "found: false",
          ],
        ],
      },
    ],
  },
  "guides/nonces": {
    question: "How do 20 concurrent transfers avoid using the same nonce?",
    paths: [
      {
        label: "Serial sends",
        names: ["Prepare", "Pending", "Assign", "Hashes"],
        steps: [
          [
            "Program",
            "Start 20 transfers. Each estimates fees and gas before taking the lock.",
            "20 transfers",
          ],
          [
            "Node",
            'One `eth_getTransactionCount(account, "pending")` gives `n`.',
            "Pending nonce: n",
          ],
          [
            "Signer",
            "Sign and submit one transfer at a time, using `n` through `n + 19`.",
            "Nonces n…n+19",
          ],
          [
            "Program",
            "Wait for each receipt outside the lock and return the 20 hashes.",
            "20 hashes",
          ],
        ],
      },
      {
        label: "Nonce too low",
        names: ["Conflict", "Lookup", "Miss", "Refresh"],
        steps: [
          ["Node", "Reject a submission because its nonce is too low.", "Nonce too low"],
          [
            "Signer",
            "Ask `eth_getTransactionByHash` in case this transaction already arrived.",
            "eth_getTransactionByHash",
          ],
          ["Node", "Return `null` because the hash is unknown.", "Unknown hash"],
          [
            "Signer",
            "Read the count again, sign with the new nonce and retry once.",
            "Refresh nonce",
          ],
        ],
      },
      {
        label: "No reply",
        names: ["Timeout", "Resend", "Known", "Wait"],
        steps: [
          ["Transport", "No reply came back. The signed transfer may have arrived.", "No reply"],
          [
            "Signer",
            "Resend the same signed bytes, keeping the nonce and hash unchanged.",
            "Resend same bytes",
          ],
          [
            "Node",
            "An “already known” reply means the node has this transaction.",
            "Already known",
          ],
          ["Program", "`Tx.send` waits for its receipt, not another signature.", "Await receipt"],
        ],
      },
    ],
  },
  "guides/simulation": {
    question: "How can a deposit see an approval that was never sent?",
    paths: [
      {
        label: "Override",
        names: ["Pack", "Request", "Execute", "Results", "State"],
        steps: [
          [
            "Program",
            "Pack `approve` and `deposit` for 100 USDC with `from: user`.",
            "Pack both calls",
          ],
          [
            "Program",
            "Request `eth_getCode` alongside an `eth_call` with temporary sender code.",
            "eth_getCode + eth_call",
          ],
          [
            "Node",
            "The executor runs the approval first. The deposit sees its allowance.",
            "Approve → deposit",
          ],
          [
            "Program",
            "The sender had no code, so use the result: `[approved, shares]`.",
            "[approved, shares]",
          ],
          ["Chain", "The real allowance and share balance never changed.", "Allowance unchanged"],
        ],
      },
      {
        label: "Sender has code",
        names: ["Code", "Discard", "Simulate", "Results"],
        steps: [
          [
            "Node",
            "`eth_getCode` finds code at `user` alongside the trial `eth_call`.",
            "Sender has code",
          ],
          [
            "Program",
            "Discard the trial result because the override replaced that code.",
            "Discard override",
          ],
          [
            "Node",
            "`eth_simulateV1` runs both calls in order with the sender’s own code.",
            "eth_simulateV1",
          ],
          [
            "Program",
            "Decode both results and a gas limit per call. Nothing is signed.",
            "Results · gas",
          ],
        ],
      },
      {
        label: "Gas limits",
        names: ["Select", "Simulate", "Limits"],
        steps: [
          [
            "Program",
            '`method: "simulateV1"` skips the code check and the override.',
            "Force simulateV1",
          ],
          [
            "Node",
            "One `eth_simulateV1` measures the approval and then the deposit.",
            "eth_simulateV1",
          ],
          [
            "Program",
            "`limits` returns the two gas limits in call order for a later send.",
            "Two gas limits",
          ],
        ],
      },
    ],
  },
  "guides/ssr": {
    question: "When does the account in the first HTML become a connected account?",
    paths: [
      {
        label: "Reconnect",
        names: ["Cookie", "Hydrate", "Check", "Confirm", "Sync"],
        steps: [
          [
            "Program",
            "The server shows the cookie’s unverified account as `reconnecting`.",
            "Cookie hint",
          ],
          [
            "Program",
            "The browser renders the same `initial` state and waits for that wallet.",
            "Hydrate initial state",
          ],
          [
            "Wallet",
            "Answer `eth_accounts`, then `eth_chainId`, without prompting.",
            "Accounts · chain",
          ],
          [
            "Program",
            "Show `connected` with the wallet’s current account, even if it changed.",
            "Account confirmed",
          ],
          [
            "Program",
            "`Connection.changes` keeps the cookie in sync with the wallet.",
            "Sync cookie",
          ],
        ],
      },
      {
        label: "Wallet missing",
        names: ["Restore", "Timeout", "Close"],
        steps: [
          [
            "Program",
            "The cookie names a wallet, so the first render shows `reconnecting`.",
            "Reconnecting",
          ],
          [
            "Program",
            "No matching wallet announces itself within the default 2 seconds.",
            "2-second timeout",
          ],
          [
            "Program",
            '`reconnect` settles on `disconnected`. The cookie now holds `{"v":1}`.',
            "Disconnected",
          ],
        ],
      },
    ],
  },
  "guides/testing": {
    question: "How does the test prove whether the payment went through?",
    paths: [
      {
        label: "Approve",
        names: ["Start", "Send", "Mine", "Assert"],
        steps: [
          [
            "Program",
            "Start a fresh Anvil node and give `TestWallet` Alice’s account.",
            "Fresh Anvil",
          ],
          [
            "Wallet",
            "Approve `pay(bob)` and forward `eth_sendTransaction` to Anvil.",
            "eth_sendTransaction",
          ],
          ["Node", "Mine the 1 wei payment and return a successful receipt.", "Mine 1 wei"],
          [
            "Program",
            'Assert `"paid"` and check that Bob’s balance rose by 1 wei.',
            "Assert balance",
          ],
        ],
      },
      {
        label: "Refuse",
        names: ["Refuse", "Error", "Handle", "Assert"],
        steps: [
          [
            "Program",
            "On a fresh node, set `approve: () => false` on `TestWallet`.",
            "Refuse prompts",
          ],
          ["Wallet", "Return error `4001` without forwarding the transaction.", "Error 4001"],
          ["Program", '`pay` catches `SignerRejected` and returns `"refused"`.', "SignerRejected"],
          ["Node", "Alice’s pending transaction count is still zero.", "Pending count: 0"],
        ],
      },
      {
        label: "Reorg",
        names: ["Receipt", "Reorg", "Mine", "Check"],
        steps: [
          ["Program", "Keep the receipt of a payment in the latest block.", "Payment receipt"],
          [
            "Node",
            "`AnvilNode.reorg(1)` rolls back that block and advances the clock.",
            "AnvilNode.reorg(1)",
          ],
          ["Node", "Mine an empty block at the same height with a different hash.", "Empty block"],
          [
            "Program",
            "Looking up the original transaction’s receipt now gives `null`.",
            "Receipt: null",
          ],
        ],
      },
    ],
  },
  "guides/transaction-button": {
    question: "Why does the deposit button need one click or two?",
    paths: [
      {
        label: "One click",
        names: ["Check", "Group", "Submit", "Poll", "Receipt"],
        steps: [
          [
            "Wallet",
            "`wallet_getCapabilities` reports support for atomic batches.",
            "wallet_getCapabilities",
          ],
          ["Program", "`Tx.plan` gives one row: `approve + deposit`.", "approve + deposit"],
          [
            "Wallet",
            "On click, confirm the chain and return a batch ID from `wallet_sendCalls`.",
            "wallet_sendCalls",
          ],
          [
            "Program",
            "Save `pending`. `Tx.wait` gets hashes via `wallet_getCallsStatus`.",
            "wallet_getCallsStatus",
          ],
          [
            "Node",
            "Return the successful receipt so the button can mark the row `done`.",
            "Batch receipt",
          ],
        ],
      },
      {
        label: "Two clicks",
        names: ["Plan", "Approve", "Wait", "Deposit", "Mined"],
        steps: [
          [
            "Program",
            "Without atomic batches, `Tx.plan` gives `approve` and `deposit` rows.",
            "Two rows",
          ],
          [
            "Wallet",
            "The first click submits only the approval with `eth_sendTransaction`.",
            "Approve tokens",
          ],
          [
            "Node",
            "The approval’s successful receipt unlocks the deposit button.",
            "Approval mined",
          ],
          [
            "Wallet",
            "The second click submits the deposit and returns its hash.",
            "Submit deposit",
          ],
          [
            "Program",
            "Wait for the deposit receipt before marking the second row `done`.",
            "Deposit mined",
          ],
        ],
      },
      {
        label: "Unknown batch",
        names: ["Restore", "Lookup", "Pending"],
        steps: [
          [
            "Program",
            "After a reload, `resume` reads this account’s pending batch from storage.",
            "Restore pending",
          ],
          [
            "Wallet",
            "The wallet cannot identify the batch. `Tx.wait` reports `UnknownBatch`.",
            "UnknownBatch",
          ],
          [
            "Program",
            "Keep the pending data. A click checks again before any new signature.",
            "Keep pending",
          ],
        ],
      },
    ],
  },
  "guides/transactions": {
    family: "guide",
    question: "When can the script return both transaction hashes?",
    paths: [
      {
        label: "Both mined",
        names: ["Simulate", "Approve", "Deposit", "Wait", "Hashes"],
        steps: [
          [
            "Node",
            "Quote fees and simulate `approve` then `deposit` for 100 USDC.",
            "Simulate both calls",
          ],
          [
            "Signer",
            "Read the pending nonce `n`, sign the approval locally and broadcast it.",
            "Approval: nonce n",
          ],
          [
            "Signer",
            "On acceptance, sign and broadcast the deposit at `n + 1` before waiting.",
            "Deposit: nonce n+1",
          ],
          [
            "Node",
            "Both `eth_getTransactionReceipt` checks show success on the first try.",
            "Two receipts",
          ],
          [
            "Program",
            "`deposit` returns the two hashes in call order. No block watch starts.",
            "Ordered hashes",
          ],
        ],
      },
      {
        label: "Still pending",
        names: ["Check", "Pending", "Watch", "Mined", "Hashes"],
        steps: [
          [
            "Program",
            "After both broadcasts, `Tx.wait` checks both hashes for receipts.",
            "Check both hashes",
          ],
          [
            "Node",
            "The approval has a receipt. The deposit still returns `null`.",
            "Deposit pending",
          ],
          [
            "Program",
            "Watch new heads and check whether the deposit’s nonce was taken.",
            "Watch new heads",
          ],
          [
            "Node",
            "A later block includes the deposit. Its receipt now shows success.",
            "Deposit mined",
          ],
          [
            "Program",
            "Return both hashes, approval first. Neither transaction was resent.",
            "Both hashes",
          ],
        ],
      },
      {
        label: "Over the limit",
        names: ["Limit", "Revert", "Reason"],
        steps: [
          [
            "Node",
            "`eth_simulateV1` runs the approval, then finds the deposit exceeds the cap.",
            "Deposit exceeds cap",
          ],
          [
            "Program",
            "`TxReverted` carries the vault’s `ERC4626ExceededMaxDeposit` reason.",
            "TxReverted",
          ],
          [
            "Program",
            "Read `reason.max` to show the limit. Neither transaction was signed.",
            "Show reason.max",
          ],
        ],
      },
    ],
  },
  "guides/wallet-selection": {
    question: "Which wallet does the picker ask, and when?",
    paths: [
      {
        label: "Connect",
        names: ["Discover", "Connect", "Accounts", "Chain", "Listen"],
        steps: [
          [
            "Program",
            "`Wallets.browser` listens for announcements before requesting providers.",
            "Discover wallets",
          ],
          ["Program", "A click sets `connecting` with the chosen wallet’s ID.", "Connecting"],
          [
            "Wallet",
            "Only the chosen wallet prompts for `eth_requestAccounts`.",
            "eth_requestAccounts",
          ],
          ["Wallet", "Return the approved accounts, then answer `eth_chainId`.", "eth_chainId"],
          [
            "Program",
            "`Connection` listens to that provider and shows the account and chain.",
            "Listen for changes",
          ],
        ],
      },
      {
        label: "Refuse",
        names: ["Connect", "Decline", "Handle"],
        steps: [
          ["Program", "A click starts `Connection.connect(wallet)`.", "Connection.connect"],
          ["Wallet", "The user declines the request for accounts.", "Prompt declined"],
          ["Program", "Restore the previous state and report `SignerRejected`.", "SignerRejected"],
        ],
      },
      {
        label: "Change account",
        names: ["Event", "Update", "Display"],
        steps: [
          [
            "Provider",
            "`accountsChanged` carries the new account list without another request.",
            "accountsChanged",
          ],
          [
            "Program",
            "`Connection.changes` gives `useConnection` the new state.",
            "Connection.changes",
          ],
          [
            "Program",
            "The picker shows `Address.checksum(connection.accounts[0])`.",
            "Address.checksum",
          ],
        ],
      },
    ],
  },
  "guides/wallets": {
    question: "What does the provider receive when you sign in?",
    paths: [
      {
        label: "On OP Mainnet",
        names: ["Accounts", "Chain", "Sign", "Return"],
        steps: [
          [
            "Wallet",
            "`eth_requestAccounts` prompts for access and returns the chosen accounts.",
            "eth_requestAccounts",
          ],
          ["Provider", "`eth_chainId` returns `0xa`, so no switch is needed.", "OP Mainnet: 0xa"],
          [
            "Program",
            "`personal_sign` takes the bytes of “Sign in to Example”, then the account.",
            "personal_sign",
          ],
          ["Wallet", "Return the signature. The app’s node receives no request.", "Signed message"],
        ],
      },
      {
        label: "Add the chain",
        names: ["Mismatch", "Unknown", "Add", "Switch", "Sign"],
        steps: [
          [
            "Wallet",
            "After account access, `eth_chainId` reports another chain.",
            "Different chain",
          ],
          ["Provider", "A switch to `0xa` fails with `UnrecognizedChain`.", "UnrecognizedChain"],
          [
            "Program",
            "Call `wallet_addEthereumChain` with the OP Mainnet settings.",
            "wallet_addEthereumChain",
          ],
          [
            "Program",
            "Ask `wallet_switchEthereumChain` again before requesting a signature.",
            "Switch to 0xa",
          ],
          ["Wallet", "`personal_sign` returns the signature on approval.", "Signature returned"],
        ],
      },
      {
        label: "Decline",
        names: ["Cancel", "Reject", "Recover"],
        steps: [
          ["Wallet", "The user closes the account prompt.", "Prompt closed"],
          [
            "Provider",
            "Error `4001` becomes an `RpcError` with reason `UserRejectedRequest`.",
            "UserRejectedRequest",
          ],
          [
            "Program",
            "`signIn` returns `undefined` without switching chains or signing.",
            "Return undefined",
          ],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
