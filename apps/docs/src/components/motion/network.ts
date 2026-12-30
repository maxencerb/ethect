import type { Trace } from "./trace.ts";

export const network = {
  "reference/block": {
    family: "exchange",
    question: "How do watchers share the latest block and follow the next one?",
    paths: [
      {
        label: "HTTP polling",
        summary: "Join two watchers to the same poller and see when the node is asked again.",
        exchange: {
          moves: [
            [0, "local", "Block.watch", "Watcher A"],
            [1.6, "local", "HTTP", "Start poller"],
            [3, "send", "Head? →", "latest"],
            [4.45, "receive", "← Head", "#104"],
            [6, "local", "Watcher B", "Joins"],
            [7.45, "decode", "Replay #104", "A + B"],
            [9, "send", "Head? →", "latest"],
            [10.45, "receive", "← Head", "#105"],
            [12, "local", "A leaves", "B remains"],
            [13.5, "local", "B leaves", "Poller off"],
          ],
          slots: [
            ["HTTP reads", [0, "0"], [3, "1"], [9, "2"]],
            ["Watcher A", [5.75, "#104"], [11.8, "#105"], [12.8, "Stopped"]],
            ["Watcher B", [7.7, "#104"], [11.8, "#105"], [14.2, "Stopped"]],
          ],
        },
        names: ["Start", "Poll", "Replay", "Share", "Stop"],
        steps: [
          ["Program", "Start one poller for the first watcher on this transport.", "Start poller"],
          [
            "Node",
            'Return the latest block with `eth_getBlockByNumber("latest", false)`.',
            "eth_getBlockByNumber",
          ],
          [
            "Program",
            "Give each new watcher the last head without another request.",
            "Replay latest head",
          ],
          [
            "Transport",
            "Poll at the chosen interval and share new heads with every watcher.",
            "Share new heads",
          ],
          ["Program", "Stop the poller when the last watcher leaves.", "Stop poller"],
        ],
      },
      {
        label: "Subscription",
        summary:
          "Open one WebSocket subscription, read the current block, then follow pushes until the watcher stops.",
        example: "watch",
        names: ["Listen", "ID", "Head", "Dedupe", "Push", "Close"],
        steps: [
          [
            "Transport",
            'Open one `eth_subscribe("newHeads")` for all watchers.',
            "Subscribe: newHeads",
          ],
          ["Node", "Acknowledge the subscription before the first read.", "Subscription ID"],
          [
            "Program",
            "Read the latest block, then process the queued headers in order.",
            "Read latest head",
          ],
          [
            "Program",
            "Block 104 arrived during the read too. Drop the queued copy so watchers see it once.",
            "Skip duplicates",
          ],
          [
            "Node",
            "Push blocks 105 and 106 on the open subscription. Both reach the watcher without another request.",
            "Two new heads",
          ],
          [
            "Transport",
            "Send `eth_unsubscribe` with ID `0x7` when the last watcher stops.",
            "eth_unsubscribe",
          ],
        ],
      },
      {
        label: "Missed blocks",
        summary: "Jump from block 104 to 107 and fill in the two missing blocks before delivery.",
        exchange: {
          moves: [
            [0, "local", "Last head", "#104"],
            [1.4, "push", "← New head", "#107"],
            [3, "send", "Get blocks →", "#105 + #106"],
            [4.5, "receive", "← Parents", "#105 + #106"],
            [6, "local", "Verify links", "#104 → #107"],
            [7.3, "decode", "In order", "105→106→107"],
          ],
          slots: [
            ["First", [7.55, "#105"]],
            ["Second", [7.95, "#106"]],
            ["Third", [8.35, "#107"]],
          ],
        },
        names: ["Gap", "Backfill", "Emit"],
        steps: [
          ["Node", "Report a head three blocks ahead of the last one.", "Head + 3"],
          ["Transport", "Fetch the two intervening blocks by number together.", "Fetch two blocks"],
          [
            "Program",
            "Check the parent hashes and emit all three heads in order.",
            "Emit three heads",
          ],
        ],
      },
      {
        label: "Refresh",
        summary: "Run once at a time, and skip the blocks that came while a run was under way.",
        exchange: {
          moves: [
            [0, "push", "← New head", "#104"],
            [1.4, "local", "Run", "at #104"],
            [3, "push", "← New head", "#105"],
            [4.4, "push", "← New head", "#106"],
            [6, "local", "Run ends", "at #104"],
            [7.4, "local", "Run", "at #106"],
          ],
          slots: [
            ["Running", [1.6, "#104"], [7.6, "#106"]],
            ["Waiting", [4.2, "#105"], [5.6, "#106"], [7.6, "None"]],
            ["Given", [6.4, "#104"]],
          ],
        },
        names: ["Run", "Wait", "Newest"],
        steps: [
          ["Program", "`Block.refresh` runs the effect at the latest block.", "Run at #104"],
          [
            "Node",
            "Two blocks come during the run. Block 106 takes the place of 105.",
            "Two new heads",
          ],
          ["Program", "Give what the run ended with, then run once at block 106.", "Run at #106"],
        ],
      },
    ],
  },
  "reference/ens/address": {
    question: "Which address record does the resolver read?",
    paths: [
      {
        label: "Ethereum",
        summary: "Look up the Ethereum address for `vitalik.eth`.",
        demo: {
          api: 'Ens.address("Vitalik.ETH")',
          moves: [
            ["decode", "Vitalik.ETH", "Name", "vitalik.eth"],
            ["pack", ["vitalik.eth", "addr(node)"], "Lookup", "DNS + addr"],
            ["Mainnet", "DNS + addr", "Record", "0xd8da…6045"],
            ["decode", "0xd8da…6045", "Record", "0xd8da…6045"],
          ],
        },
        names: ["Parse", "Encode", "Resolve", "Decode"],
        steps: [
          [
            "Program",
            "Normalise `Vitalik.ETH` to `vitalik.eth` before hashing it.",
            "Normalise vitalik.eth",
          ],
          [
            "Program",
            "Encode the DNS name and `addr(node)` for `resolveWithGateways`.",
            "DNS + addr(node)",
          ],
          [
            "Node",
            "Run the Universal Resolver with one `eth_call` at `latest`.",
            "resolveWithGateways",
          ],
          [
            "Program",
            "Decode the nonzero address and return it in lowercase as `Option.some`.",
            "Option.some(address)",
          ],
        ],
      },
      {
        label: "Base record",
        summary: "Ask the resolver on Ethereum for the name’s Base address.",
        demo: {
          api: "Ens.address → chainId: 8453",
          moves: [
            ["pack", ["8453", "0x80000000"], "Coin type", "0x80002105"],
            ["pack", ["jesse.base.eth", "0x80002105"], "Query", "addr + coin"],
            ["Mainnet", "addr + coin", "Record", "0x"],
            ["decode", "0x", "Record", "None"],
          ],
        },
        names: ["Coin", "Encode", "Lookup", "Decode"],
        steps: [
          [
            "Program",
            "Turn Base’s `chainId: 8453` into coin type `0x80002105`.",
            "8453 → 0x80002105",
          ],
          [
            "Program",
            "Encode `addr(node, coinType)` for `jesse.base.eth`.",
            "addr(node, coinType)",
          ],
          [
            "Node",
            "Look up that record on the ENS layer’s chain, still mainnet.",
            "Mainnet lookup",
          ],
          [
            "Program",
            "Decode the address or return `Option.none` for an empty record.",
            "Decode address",
          ],
        ],
      },
      {
        label: "Invalid name",
        summary: "Catch a space in the name before contacting a resolver.",
        demo: {
          api: 'Ens.address("vitalik .eth")',
          moves: [
            ["decode", "vitalik .eth", "Label", "vitalik␣"],
            ["test", ["vitalik␣", "no spaces"], "Check", "Space", true],
            ["store", "Space", "Error", "InvalidName", true],
          ],
        },
        names: ["Input", "Check", "Reject"],
        steps: [
          ["Program", "Try to normalise `vitalik .eth`.", "vitalik .eth"],
          ["Program", "Reject the space at the end of the first label.", "Disallowed space"],
          [
            "Program",
            "Fail with `EnsError` reason `InvalidName` before any request.",
            "InvalidName",
          ],
        ],
      },
    ],
  },
  "reference/ens/avatar": {
    question: "When does an avatar need more than a text lookup?",
    paths: [
      {
        label: "Image URL",
        summary: "Read a direct HTTPS image from an ENS record.",
        demo: {
          api: 'Ens.avatar("ens.eth")',
          moves: [
            ["pack", ["ens.eth", "avatar"], "Key", "avatar"],
            ["Mainnet", "text(avatar)", "Record", "https://…png"],
            ["decode", "https://…png", "Result", "Some(url)"],
          ],
        },
        names: ["Read", "URL", "Return"],
        steps: [
          ["Program", 'Start with `Ens.text("ens.eth", "avatar")`.', "Read avatar"],
          ["Node", "Return the HTTPS image URL in the resolver’s answer.", "HTTPS image URL"],
          [
            "Program",
            "Return the URL as `Option.some` without fetching the image.",
            "Option.some(url)",
          ],
        ],
      },
      {
        label: "ERC-721",
        summary: "Follow a token reference through its metadata to the image URL.",
        demo: {
          api: "Ens.avatar → tokenURI(42)",
          moves: [
            ["Mainnet", "avatar?", "Token", "#42 · ETH"],
            ["test", ["chain 1", "chain 1"], "Chain", "Match"],
            ["Mainnet", "tokenURI(42)", "URL", "/42.json"],
            ["Gateway", "/42.json", "URL", "ipfs://…"],
            ["decode", "ipfs://…", "URL", "https://…png"],
          ],
        },
        names: ["Token", "Chain", "URI", "Metadata", "Image"],
        steps: [
          [
            "Node",
            "Return an `avatar` record naming ERC-721 token `42` on Ethereum.",
            "ERC-721 #42",
          ],
          ["Program", "Check that the ENS transport is on chain `1`.", "Check chain 1"],
          [
            "Node",
            "Run `tokenURI(42)` on the token contract and return a metadata URL.",
            "tokenURI(42)",
          ],
          ["Service", "Serve the token’s JSON metadata over HTTPS.", "Metadata JSON"],
          [
            "Program",
            "Turn the metadata’s `image` into a URL, without checking ownership.",
            "Image URL",
          ],
        ],
      },
      {
        label: "Wrong chain",
        summary: "Skip a token whose chain differs from the lookup chain.",
        demo: {
          api: "Ens.avatar → Option.none()",
          moves: [
            ["Mainnet", "avatar?", "Token", "#42 · Base"],
            ["test", ["8453", "1"], "Chain", "Mismatch", true],
            ["store", "Mismatch", "Result", "None"],
          ],
        },
        names: ["Token", "Chain", "Skip"],
        steps: [
          ["Node", "Return an `avatar` record naming a token on another chain.", "Foreign token"],
          [
            "Program",
            "Compare the record’s chain ID with the ENS transport’s ID.",
            "Chain ID mismatch",
          ],
          [
            "Program",
            "Return `Option.none` without reading the token or its metadata.",
            "Option.none",
          ],
        ],
      },
    ],
  },
  "reference/ens/can-write": {
    question: "How is an account known to be allowed to change a name?",
    paths: [
      {
        label: "Its own name",
        summary: "Run the change as the account, and keep nothing of it.",
        demo: {
          api: 'Ens.canWrite("alice.eth", ALICE)',
          moves: [
            ["Mainnet", "alice.eth", "Takes", "node"],
            ["pack", ["alice.eth", "from ALICE"], "Call", "multicall"],
            ["Mainnet", "multicall", "Can write", "true"],
          ],
        },
        names: ["Find", "Call", "Try"],
        steps: [
          ["Node", "Find the resolver of `alice.eth`, and how it takes a record.", "Ens.resolver"],
          ["Program", "Make the calls that write an address and a text record.", "Ens.records"],
          ["Node", "Run them from the account with `eth_call`. No revert: `true`.", "true"],
        ],
      },
      {
        label: "Another's name",
        summary: "Read the refusal of the resolver as an answer.",
        demo: {
          api: 'Ens.canWrite("alice.eth", BOB)',
          moves: [
            ["Mainnet", "alice.eth", "Takes", "node"],
            ["pack", ["alice.eth", "from BOB"], "Call", "multicall"],
            ["Mainnet", "multicall", "Can write", "false", true],
          ],
        },
        names: ["Find", "Call", "Try"],
        steps: [
          ["Node", "Find the resolver of `alice.eth`, and how it takes a record.", "Ens.resolver"],
          ["Program", "Make the same calls. Nothing is sent.", "Ens.records"],
          ["Node", "Run them from the other account. The resolver reverts: `false`.", "false"],
        ],
      },
    ],
  },
  "reference/ens/layer": {
    question: "Where does an ENS lookup go when the app reads another chain?",
    paths: [
      {
        label: "Mainnet names",
        summary: "Keep the balance read on Base while resolving the account’s name on Ethereum.",
        demo: {
          api: "Ens.layer() → Ens.name(user)",
          moves: [
            ["store", "mainnet", "ENS", "Chain 1"],
            ["Base", "getBalance", "Balance", "2 ETH"],
            ["Mainnet", "reverse user", "Name", "vitalik.eth"],
            ["pack", ["2 ETH", "vitalik.eth"], "ENS", "Resolved"],
          ],
        },
        names: ["Setup", "Base", "Mainnet", "Return"],
        steps: [
          ["Program", "Give `Ens.layer()` its own mainnet transport.", "Mainnet ENS layer"],
          ["Transport", "Route the app’s `Eth.getBalance` to Base.", "Base: eth_getBalance"],
          [
            "Transport",
            "Send the `eth_call` for `Ens.name(user)` to mainnet’s resolver.",
            "Mainnet: eth_call",
          ],
          [
            "Program",
            "Return the Base balance alongside the mainnet name lookup result.",
            "{ balance, name }",
          ],
        ],
      },
      {
        label: "Offchain record",
        summary: "Check the sender and verify the gateway’s answer with a resolver callback.",
        demo: {
          api: "Ens.layer() → OffchainLookup",
          moves: [
            ["Mainnet", "resolver", "Lookup", "Offchain"],
            ["test", ["sender", "resolver"], "Sender", "Match"],
            ["Gateway", "GET record", "Answer", "0xab…42"],
            ["Mainnet", "0xab…42", "Answer", "0x00…2a"],
            ["decode", "0x00…2a", "Answer", "0x0000…002a"],
          ],
        },
        names: ["Lookup", "Sender", "Gateway", "Callback", "Decode"],
        steps: [
          ["Node", "Revert the resolver’s `eth_call` with `OffchainLookup`.", "OffchainLookup"],
          [
            "Program",
            "Check the sender against the contract called, then ask its gateway.",
            "Verify sender",
          ],
          ["Service", "Return the gateway’s answer to the layer’s `fetch`.", "Gateway response"],
          [
            "Transport",
            "Call the same resolver again with the answer and `extraData`.",
            "Resolver callback",
          ],
          [
            "Program",
            "Decode the resolver’s result, not the gateway response, as the record.",
            "Decode record",
          ],
        ],
      },
    ],
  },
  "reference/ens/lookup": {
    question: "How does one field take a name or an address?",
    paths: [
      {
        label: "A name",
        summary: "Find the address of the name that was typed.",
        demo: {
          api: 'Ens.lookup("Vitalik.eth")',
          moves: [
            ["decode", "Vitalik.eth", "Name", "vitalik.eth"],
            ["Mainnet", "vitalik.eth", "Address", "0xd8da…6045"],
            ["store", "0xd8da…6045", "Result", "Account"],
          ],
        },
        names: ["Read", "Ask", "Account"],
        steps: [
          ["Program", "Read the text as a name, and normalise it.", "vitalik.eth"],
          ["Node", "Ask the Universal Resolver for its address.", "0xd8da…6045"],
          ["Program", "Give the address and the name that was typed.", "Ens.Account"],
        ],
      },
      {
        label: "An address",
        summary: "Find the primary name of the address that was typed.",
        demo: {
          api: 'Ens.lookup("0xd8da…6045")',
          moves: [
            ["decode", "0xd8da…6045", "Address", "Valid"],
            ["Mainnet", "reverse 0xd8da…6045", "Name", "vitalik.eth"],
            ["store", "vitalik.eth", "Result", "Account"],
          ],
        },
        names: ["Read", "Ask", "Account"],
        steps: [
          ["Program", "Read the text as an address, and check its checksum.", "0xd8da…6045"],
          ["Node", "Ask for its primary name, checked to point back.", "vitalik.eth"],
          ["Program", "Give the address, with its name when it has one.", "Ens.Account"],
        ],
      },
      {
        label: "A mistyped address",
        summary: "Refuse an address that misses a character, before any request.",
        demo: {
          api: "Ens.lookup → EnsError",
          moves: [
            ["decode", "0xd8da…604", "Text", "39 digits"],
            ["test", ["39 digits", "40 digits"], "Check", "Too short", true],
            ["store", "Too short", "Error", "InvalidName", true],
          ],
        },
        names: ["Read", "Check", "Reject"],
        steps: [
          ["Program", "Read a text that starts as an address does.", "0xd8da…604"],
          ["Program", "Count its digits: one is missing.", "Too short"],
          ["Program", "Fail with a message for the person. Nothing is sent.", "InvalidName"],
        ],
      },
    ],
  },
  "reference/ens/name": {
    question: "How is a primary name checked against the account that claims it?",
    paths: [
      {
        label: "Verified name",
        summary:
          "Confirm a reverse record by resolving the returned name back to the same address.",
        demo: {
          api: "Ens.name(USER)",
          moves: [
            ["pack", ["0xd8da…6045", "coin 60"], "Query", "Reverse"],
            ["Mainnet", "reverse USER", "Name", "vitalik.eth"],
            ["test", ["vitalik.eth", "vitalik.eth"], "Check", "Match"],
            ["store", "vitalik.eth", "Query", "Some"],
          ],
        },
        names: ["Reverse", "Resolve", "Check", "Name"],
        steps: [
          [
            "Program",
            "Encode `reverseWithGateways` for `USER` and Ethereum coin type `60`.",
            "reverseWithGateways",
          ],
          [
            "Node",
            "Read the name and resolve it back to `USER` in one `eth_call`.",
            "Resolve to USER",
          ],
          ["Program", "Check that `vitalik.eth` is already normalised.", "Check normalisation"],
          ["Program", 'Return `Option.some("vitalik.eth")`.', "vitalik.eth"],
        ],
      },
      {
        label: "Address mismatch",
        summary: "Show the address when the name resolves to somebody else.",
        demo: {
          api: "Ens.name(USER) → Option.none()",
          moves: [
            ["Mainnet", "reverse USER", "Claim", "alice.eth"],
            ["test", ["0x7099…79c8", "0xd8da…6045"], "Check", "Mismatch", true],
            ["store", "0xd8da…6045", "Show", "0xd8da…6045"],
          ],
        },
        names: ["Reverse", "Mismatch", "Address"],
        steps: [
          ["Node", "Read the name claimed by the account’s reverse record.", "Reverse record"],
          [
            "Node",
            "Find a different address and revert with `ReverseAddressMismatch`.",
            "ReverseAddressMismatch",
          ],
          [
            "Program",
            "Treat the mismatch as `Option.none` and show the address instead.",
            "Show address",
          ],
        ],
      },
      {
        label: "Mixed case",
        summary: "Reject a reverse name that differs from its normalized spelling.",
        demo: {
          api: "Ens.name(USER) → Option.none()",
          moves: [
            ["Mainnet", "reverse USER", "Reply", "Vitalik.eth"],
            ["test", ["Vitalik.eth", "vitalik.eth"], "Check", "Mixed case", true],
            ["store", "Mixed case", "Result", "None"],
          ],
        },
        names: ["Record", "Compare", "Skip"],
        steps: [
          ["Node", "Return `Vitalik.eth` after the address check passes.", "Vitalik.eth"],
          [
            "Program",
            "Compare the returned name with its normal form, `vitalik.eth`.",
            "Compare spellings",
          ],
          [
            "Program",
            "Return `Option.none` rather than substitute a different spelling.",
            "Option.none",
          ],
        ],
      },
    ],
  },
  "reference/ens/normalize": {
    question: "How do two spellings of a name become one hash?",
    paths: [
      {
        label: "One node",
        summary: "Hash `Alice.ETH` as the contracts of ENS hash `alice.eth`.",
        demo: {
          api: 'Ens.namehash("Alice.ETH")',
          moves: [
            ["decode", "Alice.ETH", "Name", "alice.eth"],
            ["hash", ["0x00…00", "eth"], "Node", "0x93cd…c4ae"],
            ["hash", ["0x93cd…c4ae", "alice"], "Node", "0x7871…3dec"],
          ],
        },
        names: ["Spell", "Parent", "Name"],
        steps: [
          ["Program", "Normalise `Alice.ETH` to `alice.eth`.", "alice.eth"],
          [
            "Program",
            "Hash the last label, `eth`, onto the 32 zero bytes of the root.",
            "Node of eth",
          ],
          ["Program", "Hash `alice` onto the node of `eth`. Nothing is sent.", "Node of alice.eth"],
        ],
      },
      {
        label: "Lookalike",
        summary: "Refuse a name with a Cyrillic letter that looks like a Latin one.",
        demo: {
          api: "Ens.normalize → EnsError",
          moves: [
            ["decode", "аlice.eth", "Name", "а + lice"],
            ["test", ["Cyrillic", "Latin"], "Check", "Mixture", true],
            ["store", "Mixture", "Error", "InvalidName", true],
          ],
        },
        names: ["Input", "Scripts", "Reject"],
        steps: [
          ["Program", "Read the letters of the first label.", "Read the label"],
          ["Program", "Find letters of two scripts in one word.", "Illegal mixture"],
          ["Program", "Fail with `InvalidName`, and give no spelling.", "InvalidName"],
        ],
      },
    ],
  },
  "reference/ens/records": {
    question: "Which call writes the same record on two kinds of resolver?",
    paths: [
      {
        label: "ENSv1",
        summary: "Write the URL of a name whose resolver takes its hash.",
        demo: {
          api: 'records.setText("url", …)',
          moves: [
            ["Mainnet", "alice.eth", "Takes", "node"],
            ["pack", ["0x7871…3dec", "url"], "Call", "setText"],
            ["Mainnet", "setText", "Record", "Written"],
          ],
        },
        names: ["Find", "Call", "Send"],
        steps: [
          ["Node", "Find the resolver of `alice.eth`, and that it takes a node.", "Ens.records"],
          ["Program", "Make `setText(bytes32 node, …)`. Nothing is sent yet.", "setText(node, …)"],
          ["Node", "Take the transaction `Tx.send` signs, and keep the record.", "Tx.send"],
        ],
      },
      {
        label: "ENSv2",
        summary: "Run the same line for a name whose resolver takes the name itself.",
        demo: {
          api: 'records.setText("url", …)',
          moves: [
            ["Mainnet", "alice.eth", "Takes", "name"],
            ["pack", ["alice.eth", "url"], "Call", "setText"],
            ["Mainnet", "setText", "Record", "Written"],
          ],
        },
        names: ["Find", "Call", "Send"],
        steps: [
          ["Node", "Find the resolver of `alice.eth`, and that it takes a name.", "Ens.records"],
          [
            "Program",
            "Make `setText(bytes name, …)`, the name as DNS writes it.",
            "setText(name, …)",
          ],
          ["Node", "Take the transaction `Tx.send` signs, and keep the record.", "Tx.send"],
        ],
      },
      {
        label: "Not allowed",
        summary: "With a key, refuse an account that may not write before anything is sent.",
        demo: {
          api: "Tx.send → TxReverted",
          moves: [
            ["pack", ["alice.eth", "url"], "Call", "setText"],
            ["Mainnet", "estimate", "Answer", "Reverted", true],
            ["store", "Reverted", "Sent", "Nothing"],
          ],
        },
        names: ["Call", "Try", "Stop"],
        steps: [
          ["Program", "Make the call as anyone can: it is data.", "setText"],
          ["Node", "Revert the estimate: this account may not write the record.", "Revert"],
          ["Program", "Fail with `TxReverted`. No transaction was signed.", "TxReverted"],
        ],
      },
    ],
  },
  "reference/ens/resolver": {
    question: "Which contract keeps the records of a name?",
    paths: [
      {
        label: "ENSv1",
        summary: "Look behind the relay that ENSv2 gives for a name of ENSv1.",
        demo: {
          api: 'Ens.resolver("vitalik.eth")',
          moves: [
            ["Mainnet", "findResolver", "Address", "0x394d…c398"],
            ["Mainnet", "getResolver", "Address", "0x231b…8e63"],
            ["Mainnet", "interfaces?", "Takes", "node"],
          ],
        },
        names: ["Find", "Behind", "Kind"],
        steps: [
          ["Node", "Ask the Universal Resolver, which gives the relay.", "findResolver"],
          ["Node", "Ask the relay which resolver it passes the name to.", "getResolver"],
          ["Node", "Ask that resolver what it takes: the hash of the name.", "supportsInterface"],
        ],
      },
      {
        label: "ENSv2",
        summary: "Find a resolver that takes the name itself.",
        demo: {
          api: 'Ens.resolver("nick.eth")',
          moves: [
            ["Mainnet", "findResolver", "Address", "0xf4f1…c341"],
            ["Mainnet", "interfaces?", "Takes", "name"],
          ],
        },
        names: ["Find", "Kind"],
        steps: [
          ["Node", "Ask the Universal Resolver, which gives the resolver itself.", "findResolver"],
          ["Node", "Ask it what it takes. It is no relay: the search ends.", "supportsInterface"],
        ],
      },
    ],
  },
  "reference/ens/text": {
    question: "What changes between a single text record and a whole profile?",
    paths: [
      {
        label: "One record",
        summary: "Fetch the profile’s URL without modifying the record key.",
        demo: {
          api: 'Ens.text("vitalik.eth", "url")',
          moves: [
            ["pack", ["vitalik.eth", "url"], "Key", "url"],
            ["Mainnet", "text(url)", "Text", "https://…ca"],
            ["decode", "https://…ca", "Result", "Some(text)"],
          ],
        },
        names: ["Key", "Read", "Text"],
        steps: [
          [
            "Program",
            'Normalise `vitalik.eth` but leave the key `"url"` unchanged.',
            "Preserve key: url",
          ],
          ["Node", 'Run `text(node, "url")` through the Universal Resolver.', 'text(node, "url")'],
          [
            "Program",
            "Return the nonempty text as written, without validating it as a URL.",
            "Raw record text",
          ],
        ],
      },
      {
        label: "Four records",
        summary: "Collect four profile fields in one call and restore their keys.",
        demo: {
          api: "Call.all → Ens.text × 4",
          moves: [
            ["pack", ["description", "url", "twitter + git"], "Keys", "4"],
            ["pack", ["4 keys", "resolver"], "Reads", "1 batch"],
            ["Mainnet", "aggregate3", "Records", "3 + 1 empty"],
            ["decode", "empty github", "Records", "GitHub None"],
          ],
        },
        names: ["Keys", "Group", "Resolve", "Profile"],
        steps: [
          [
            "Program",
            "Read `description`, `url`, `com.twitter` and `com.github` together.",
            "Four text keys",
          ],
          [
            "Transport",
            "Send the four compatible resolver calls to Multicall3 in one `eth_call`.",
            "Multicall3.aggregate3",
          ],
          ["Node", "Return one result per record, in call order.", "Four results"],
          [
            "Program",
            "Keep each answer under its key, with `Option.none` for empty records.",
            "Profile by key",
          ],
        ],
      },
    ],
  },
  "reference/ev": {
    question: "Where do the logs for a Transfer event come from?",
    paths: [
      {
        label: "Receipt logs",
        summary: "Decode transfers from a receipt the program already holds.",
        demo: {
          api: "Ev.decode(Transfer, receipt.logs)",
          moves: [
            ["queue", ["log 0", "log 1", "log 2"], "Logs", "3"],
            ["select", ["Approval", "Transfer"], "Topic", "Transfer"],
            ["pack", ["Alice", "Bob", "0x2a"], "Value", "42n"],
            ["store", "Alice → Bob", "Logs", "1 match"],
          ],
        },
        names: ["Logs", "Topic", "Fields", "Decode"],
        steps: [
          ["Program", "Pass `receipt.logs` directly to `Ev.decode`.", "receipt.logs"],
          ["Program", "Match `Transfer.topic` and the two indexed fields.", "Transfer.topic"],
          [
            "Program",
            "Read `from` and `to` from the topics and `value` from the data.",
            "from · to · value",
          ],
          [
            "Program",
            "Return `Transfer` instances in log order, each with its `log`.",
            "Transfer[]",
          ],
        ],
      },
      {
        label: "Past blocks",
        summary: "Find matching transfers over a range of blocks.",
        demo: {
          api: "Ev.logs(Transfer, options)",
          moves: [
            ["pack", ["Transfer", "100 … 105"], "Range", "100–105"],
            ["Node", "eth_getLogs", "Logs", "2"],
            ["decode", "0x2a · 0x07", "Values", "42n · 7n"],
          ],
        },
        names: ["Filter", "Fetch", "Decode"],
        steps: [
          [
            "Program",
            "Build the `Ev.logs` filter from `Transfer` and the block range.",
            "Build log filter",
          ],
          ["Node", "Return matching logs for `eth_getLogs`.", "eth_getLogs"],
          ["Program", "Decode the logs locally into one array of transfers.", "Decode transfers"],
        ],
      },
      {
        label: "Live subscription",
        summary: "Receive a new transfer as a pushed log and decode it for the watcher.",
        demo: {
          api: "Ev.watch(Transfer)",
          moves: [
            ["store", "latest 104", "Start", "#105"],
            ["Node", "logs · USDC", "Stream", "ID 0x7"],
            ["push", "#105 · 0x7", "Log", "0x00…2a"],
            ["decode", "0x00…2a", "Log", "42n"],
          ],
        },
        names: ["Watch", "Listen", "Push", "Decode"],
        steps: [
          [
            "Program",
            "Start `Ev.watch(Transfer)` at the block after the latest.",
            "Ev.watch(Transfer)",
          ],
          [
            "Transport",
            "Subscribe to matching logs before checking for missed ones.",
            'eth_subscribe("logs")',
          ],
          ["Node", "Push new logs as transfers are mined.", "Push transfer log"],
          ["Program", "Decode each new transfer and emit it on the stream.", "Emit Transfer"],
        ],
      },
    ],
  },
  "reference/ev/logs": {
    question: "How does one range of USDC transfers become one array?",
    paths: [
      {
        label: "Full range",
        summary: "Read a hundred blocks of USDC transfers in one request.",
        demo: {
          api: "Ev.logs(Transfer, options)",
          moves: [
            ["pack", ["USDC", "0xddf252ad"], "Topic", "Transfer"],
            ["Node", "19000000…99", "Logs", "2"],
            ["queue", ["#04", "#77"], "Values", "42n · 7n"],
          ],
        },
        names: ["Filter", "Fetch", "Decode"],
        steps: [
          ["Program", "Filter by the USDC address and `Transfer.topic`.", "USDC + Transfer.topic"],
          [
            "Node",
            "Answer `eth_getLogs` for blocks 19,000,000 through 19,000,099 inclusive.",
            "100 blocks",
          ],
          [
            "Program",
            "Decode the matching logs into transfers in chain order.",
            "Ordered transfers",
          ],
        ],
      },
      {
        label: "Range refused",
        summary: "Split a rejected range in half and combine the results in order.",
        demo: {
          api: "Ev.logs → retry a smaller range",
          moves: [
            ["Node", "100 blocks", "Range", "Refused", true],
            ["pack", ["100", "÷ 2"], "Range", "50"],
            ["Node", "19000000…49", "Logs", "2"],
            ["Node", "19000050…99", "Logs", "2 + 1"],
            ["queue", ["#04", "#31", "#77"], "Result", "3 transfers"],
          ],
        },
        names: ["Refusal", "Split", "First", "Second", "Merge"],
        steps: [
          [
            "Node",
            "Refuse the 100-block `eth_getLogs` request without giving a limit.",
            "Range refused",
          ],
          ["Program", "Halve the range and ask for the first 50 blocks.", "100 → 50"],
          ["Node", "Return matching logs from the first 50 blocks.", "First 50 blocks"],
          [
            "Transport",
            "Fetch the remaining 50 blocks with a second, nonoverlapping range.",
            "Next 50 blocks",
          ],
          ["Program", "Join the logs in order and decode them as one array.", "Merge log ranges"],
        ],
      },
      {
        label: "One block fails",
        summary: "See the node error that escapes when the range cannot shrink any further.",
        demo: {
          api: "Ev.logs → RpcError",
          moves: [
            ["queue", ["4", "2", "1"], "Blocks", "1"],
            ["Node", "19000000", "Reply", "Refused", true],
            ["decode", "Refused", "Error", "RpcError", true],
          ],
        },
        names: ["Range", "Refusal", "Error"],
        steps: [
          ["Program", "Narrow a refused range until only one block remains.", "One block left"],
          ["Node", "Refuse `eth_getLogs` even for that block.", "eth_getLogs refused"],
          [
            "Program",
            "Fail with the node’s `RpcError` rather than return a partial array.",
            "RpcError",
          ],
        ],
      },
    ],
  },
  "reference/ev/pages": {
    question: "Which blocks does the next page cover?",
    paths: [
      {
        label: "Backfill",
        summary: "Save confirmed deposits page by page and advance the cursor.",
        demo: {
          api: "Ev.pages → confirmations: 12",
          moves: [
            ["store", "19000000n", "Cursor", "19000000"],
            ["pack", ["19000025", "− 12"], "Through", "19000013"],
            ["Node", "19000000…13", "Logs", "2"],
            ["queue", ["log A", "log B"], "Logs", "2 saved"],
            ["store", "19000013 + 1", "Cursor", "19000014"],
          ],
        },
        names: ["Cursor", "Depth", "Fetch", "Emit", "Advance"],
        steps: [
          ["Program", "Start the USDC transfer cursor at block 19,000,000.", "Cursor: 19,000,000"],
          ["Program", "Set the last eligible block to `head.number - 12n`.", "head.number - 12n"],
          [
            "Node",
            "Return the range’s logs and, if requested, its last block’s hash.",
            "Logs + hash",
          ],
          [
            "Program",
            "Emit the range, hash and decoded transfers even if none matched.",
            "Emit page",
          ],
          ["Program", "Resume at `page.toBlock + 1n`.", "page.toBlock + 1n"],
        ],
      },
      {
        label: "One new block",
        summary: "Query the newly confirmed block by its exact hash.",
        demo: {
          api: "Ev.pages → blockHash",
          moves: [
            ["chain", ["105", "…", "117"], "Depth", "12"],
            ["select", ["#105", "#117"], "Block", "#105"],
            ["Node", "0xab…05", "Logs", "1"],
            ["store", "#105…105", "Block", "Next 106"],
          ],
        },
        names: ["Depth", "Hash", "Filter", "Emit"],
        steps: [
          ["Chain", "Add the twelfth block after the one at the cursor.", "12 confirmations"],
          [
            "Program",
            "Find the newly eligible block’s hash in the heads from `Block.watch`.",
            "Find block hash",
          ],
          ["Node", "Answer `eth_getLogs` for that `blockHash` alone.", "Filter by blockHash"],
          [
            "Program",
            "Emit a page with `fromBlock` equal to `toBlock` and advance by one.",
            "Single-block page",
          ],
        ],
      },
      {
        label: "Reorg",
        summary: "Rewind the cursor and replace stored events on a changed branch.",
        demo: {
          api: "Ev.pages → replace logs",
          moves: [
            ["fork", ["104", "105a", "105b"], "Tip", "105b"],
            ["store", "#105", "Cursor", "105"],
            ["Node", "logs 105b", "Events", "2"],
            ["store", "105b · 2 logs", "Events", "2 saved"],
          ],
        },
        names: ["Reorg", "Rewind", "Fetch", "Replace"],
        steps: [
          ["Chain", "Replace a recent block that an earlier page covered.", "Block replaced"],
          [
            "Program",
            "Move the cursor back to the first replaced block in the tracked range.",
            "Rewind cursor",
          ],
          [
            "Node",
            "Return logs for the replacement blocks once they are deep enough.",
            "Replacement logs",
          ],
          [
            "Program",
            "Replace saved events from the new page’s `fromBlock` onward.",
            "Replace saved events",
          ],
        ],
      },
    ],
  },
  "reference/ev/source": {
    question: "How does the transport deliver live logs without leaving a gap?",
    paths: [
      {
        label: "Subscription",
        summary: "Fill in missed logs before switching to live messages on each connection.",
        demo: {
          api: "Ev.watch → Ev.subscription",
          moves: [
            ["Node", "subscribe", "Stream", "ID 0x7"],
            ["Node", "backfill", "Past", "A · B"],
            ["dedupe", ["A", "B", "B", "C"], "Emitted", "A · B · C"],
            ["Node", "reconnect", "Stream", "ID 0x8"],
          ],
        },
        names: ["Listen", "Backfill", "Deliver", "Reopen"],
        steps: [
          [
            "Node",
            'Accept `eth_subscribe("logs")` with the address and topics.',
            'eth_subscribe("logs")',
          ],
          [
            "Transport",
            "Read the head and fetch missed logs while new pushes wait.",
            "Fetch missed logs",
          ],
          [
            "Program",
            "Deliver the backfill first, then the pushes, skipping duplicate logs.",
            "Backfill → live",
          ],
          [
            "Transport",
            "On reconnect, resubscribe before checking for lost or missed logs.",
            "Resubscribe",
          ],
        ],
      },
      {
        label: "Node filter",
        summary: "Collect changes from a node filter and release it when the stream stops.",
        demo: {
          api: "Ev.watch → Ev.filter",
          moves: [
            ["Node", "newFilter", "Filter", "0x7"],
            ["Node", "backfill", "Logs", "A · B"],
            ["Node", "changes 0x7", "Logs", "B · C"],
            ["dedupe", ["A", "B", "B", "C"], "Emitted", "A · B · C"],
            ["Node", "remove 0x7", "Filter", "Closed"],
          ],
        },
        names: ["Filter", "Buffer", "Poll", "Dedupe", "Close"],
        steps: [
          [
            "Transport",
            "Without push support, install a log filter with `eth_newFilter`.",
            "eth_newFilter",
          ],
          [
            "Node",
            "Keep matching logs while the program reads the past with `eth_getLogs`.",
            "Buffer matching logs",
          ],
          [
            "Transport",
            "Ask for `eth_getFilterChanges` on each new head by default.",
            "eth_getFilterChanges",
          ],
          [
            "Program",
            "Discard overlaps with the backfill by block hash and log index.",
            "Drop duplicates",
          ],
          ["Transport", "Send `eth_uninstallFilter` when the stream ends.", "eth_uninstallFilter"],
        ],
      },
      {
        label: "Block polling",
        summary: "Follow block hashes when the node cannot keep a filter open.",
        demo: {
          api: "Ev.watch → Ev.polling",
          moves: [
            ["Node", "newFilter", "Filter", "Unsupported", true],
            ["chain", ["103", "104", "105"], "Head", "105"],
            ["Node", "logs 105a", "Log", "A"],
            ["fork", ["104", "105a", "105b"], "Log", "A removed"],
          ],
        },
        names: ["Refusal", "Poll", "Filter", "Removal"],
        steps: [
          ["Node", "Report that `eth_newFilter` is unsupported.", "Filters unsupported"],
          ["Program", "Switch to `Ev.polling` and follow heads from `Block.watch`.", "Ev.polling"],
          [
            "Transport",
            "Read past logs by range, then use `eth_getLogs` by hash for each head.",
            "Range → blockHash",
          ],
          [
            "Program",
            "On a short reorg, emit lost logs as `removed` before their replacements.",
            "removed: true",
          ],
        ],
      },
    ],
  },
  "reference/ev/watch": {
    question: "When does the first event reach the stream?",
    paths: [
      {
        label: "Live only",
        summary: "Watch USDC transfers starting with the next block.",
        demo: {
          api: "Ev.watch(Transfer, { address: USDC })",
          moves: [
            ["pack", ["USDC", "Transfer"], "Filter", "Ready"],
            ["Node", "latest", "Head", "#104"],
            ["Node", "newFilter", "Filter", "ID 0x7"],
            ["Node", "changes 0x7", "Value", "0x00…2a"],
            ["decode", "0x00…2a", "Value", "42n"],
          ],
        },
        names: ["Filter", "Start", "Install", "Poll", "Emit"],
        steps: [
          [
            "Program",
            "Encode the USDC address and `Transfer` topic for `Ev.watch`.",
            "USDC transfer filter",
          ],
          ["Node", "Return the latest block so the watch can start at the next one.", "Latest + 1"],
          [
            "Transport",
            "On HTTP with filters, run `eth_newFilter` and read any missed logs.",
            "eth_newFilter",
          ],
          ["Transport", "Read `eth_getFilterChanges` on each new head.", "eth_getFilterChanges"],
          [
            "Program",
            "Decode and emit new transfers without waiting for confirmations.",
            "Emit Transfer",
          ],
        ],
      },
      {
        label: "Past first",
        summary: "Read older deposits before delivering queued live events.",
        demo: {
          api: "Ev.watch(Deposit, options)",
          moves: [
            ["pack", ["owner Alice", "19000000"], "Owner", "Alice"],
            ["Node", "subscribe", "Stream", "ID 0x7"],
            ["Node", "backfill", "Deposits", "A · B"],
            ["dedupe", ["A", "B", "B", "C"], "Deposits", "A · B · C"],
          ],
        },
        names: ["Owner", "Listen", "Backfill", "Deliver"],
        steps: [
          [
            "Program",
            "Filter `Deposit` by `owner: user` starting at block 19,000,000.",
            "Deposit: owner",
          ],
          ["Node", "Accept the log subscription before the historical read.", "Subscribe first"],
          [
            "Transport",
            "Read deposits from `fromBlock` through the head with `eth_getLogs`.",
            "Backfill deposits",
          ],
          [
            "Program",
            "Emit past deposits before live ones, skipping logs seen in both.",
            "Past → live",
          ],
        ],
      },
      {
        label: "Five confirmations",
        summary: "Wait until deposits have five confirmations before emitting them.",
        demo: {
          api: "Ev.watch → confirmations: 5",
          moves: [
            ["store", "5", "Required", "5"],
            ["chain", ["105", "…", "110"], "Through", "#105"],
            ["Node", "logs #105", "Deposits", "2"],
            ["queue", ["A", "B"], "Deposits", "2 emitted"],
          ],
        },
        names: ["Pages", "Depth", "Fetch", "Emit"],
        steps: [
          ["Program", "Use `Ev.pages` instead of `Ev.Source` for `confirmations: 5`.", "Ev.pages"],
          ["Chain", "Add five blocks after the block containing a deposit.", "5 confirmations"],
          ["Node", "Return logs for the block that is now deep enough.", "Confirmed logs"],
          ["Program", "Emit the page’s decoded deposits one at a time.", "Emit each Deposit"],
        ],
      },
    ],
  },
  "reference/fn": {
    question: "When does calling balanceOf actually send a request?",
    paths: [
      {
        label: "Read a balance",
        summary: "Turn a function signature and an address into a typed USDC balance.",
        demo: {
          api: "Fn.view → balanceOf(USER)",
          moves: [
            ["pack", ["address", "uint256"], "Function", "balanceOf"],
            ["store", "0xf39f…2266", "Argument", "USER"],
            ["pack", ["0x70a08231", "USER"], "Data", "0x70a0…2266"],
            ["Node", "0x70a0…2266", "Data", "0x00…2a"],
            ["decode", "0x00…2a", "Data", "42n"],
          ],
        },
        names: ["Define", "Describe", "Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Define `balanceOf(address)` with `Fn.view` and a `uint256` result.",
            "balanceOf(address)",
          ],
          [
            "Program",
            "Keep `balanceOf(USER)` as plain `{ fn: balanceOf, args: [USER] }`.",
            "balanceOf(USER)",
          ],
          [
            "Program",
            "Run the read: it encodes `0x70a08231` followed by the padded address.",
            "0x70a08231 + USER",
          ],
          ["Node", "Execute `eth_call` against `USDC` at `latest`.", "eth_call: USDC"],
          ["Program", "Decode the returned word as a `bigint` balance.", "balance: bigint"],
        ],
      },
      {
        label: "Empty reply",
        summary: "Call an address with no contract and see why empty bytes fail to decode.",
        demo: {
          api: "yield* read → AbiError",
          moves: [
            ["pack", ["balanceOf", "USER"], "Data", "0x70a0…2266"],
            ["Node", "0x70a0…2266", "Bytes", "0x"],
            ["test", ["0 bytes", "32 needed"], "Error", "AbiError", true],
          ],
        },
        names: ["Target", "Empty", "Error"],
        steps: [
          [
            "Program",
            "Use the same `balanceOf(USER)` data at an address without a contract.",
            "No contract",
          ],
          ["Node", "Return `0x` from `eth_call`.", "Empty bytes: 0x"],
          [
            "Program",
            "Fail with `AbiError` because an empty reply is not a `uint256` zero.",
            "AbiError",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc6909": {
    question: "How does one contract hold many tokens?",
    paths: [
      {
        label: "Read a claim",
        summary: "Ask the pool manager of Uniswap v4 what an account can claim of USDC.",
        demo: {
          api: "Erc6909(POOL_MANAGER).balanceOf",
          moves: [
            ["pack", ["owner", "USDC as id"], "Data", "0x00fd…eb48"],
            ["Node", "0x00fd…eb48", "Bytes", "0x…0f4240"],
            ["decode", "0x…0f4240", "Claim", "1000000n"],
          ],
        },
        names: ["Encode", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Encode the owner, and the address of USDC as a number: that is the id.",
            "balanceOf(owner, id)",
          ],
          ["Node", "Run one `eth_call` on `POOL_MANAGER`.", "eth_call: POOL_MANAGER"],
          ["Program", "Decode the balance of that id, in units of USDC.", "1000000n"],
        ],
      },
      {
        label: "Allow one id",
        summary: "Let an account move some of one token, and nothing of the others.",
        demo: {
          api: "Erc6909(TOKENS).approve(Bob, 7n, 30n)",
          moves: [
            ["pack", ["Bob", "id 7", "30"], "Approval", "30 of id 7"],
            ["Node", "30 of id 7", "Allowance", "30"],
            ["test", ["id 8", "id 7"], "Move id 8", "Reverts", true],
          ],
        },
        names: ["Encode", "Send", "Limit"],
        steps: [
          [
            "Program",
            "Encode who may move the tokens, the id, then the amount.",
            "approve(Bob, 7n, 30n)",
          ],
          [
            "Node",
            "Mine the transaction. The contract keeps one allowance for each id.",
            "Approval",
          ],
          [
            "Chain",
            "The contract refuses a transfer of another id by the same account.",
            "Reverts",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc165": {
    question: "Why is one yes not enough?",
    paths: [
      {
        label: "An ERC-721",
        summary: "A contract that answers as the standard says passes.",
        demo: {
          api: "Erc165.supports(NFT, 0x80ac58cd)",
          moves: [
            ["pack", ["NFT", "0x80ac58cd"], "Data", "3 questions"],
            ["Node", "3 questions", "Answers", "yes, no, yes"],
            ["test", ["yes, no, yes", "yes, no, yes"], "Supports", "true"],
          ],
        },
        names: ["Encode", "Ask", "Answer"],
        steps: [
          [
            "Program",
            "Put the contract and the id after the code that asks.",
            "Code, NFT, 0x80ac58cd",
          ],
          [
            "Node",
            "Ask for ERC-165 itself, for `0xffffffff`, then for the id, with 30,000 gas each.",
            "One eth_call",
          ],
          ["Program", "Read the one word that comes back.", "true"],
        ],
      },
      {
        label: "Yes to everything",
        summary: "A contract that says yes to `0xffffffff`, the id of nothing, does not pass.",
        demo: {
          api: "Erc165.supports(LIAR, 0x80ac58cd)",
          moves: [
            ["pack", ["LIAR", "0x80ac58cd"], "Data", "3 questions"],
            ["Node", "3 questions", "Answers", "yes, yes, yes"],
            ["test", ["yes, yes, yes", "yes, no, yes"], "Supports", "false", true],
          ],
        },
        names: ["Encode", "Ask", "Answer"],
        steps: [
          [
            "Program",
            "Put the contract and the id after the code that asks.",
            "Code, LIAR, 0x80ac58cd",
          ],
          ["Node", "The contract answers yes three times.", "One eth_call"],
          ["Program", "A yes to `0xffffffff` says nothing of the others.", "false"],
        ],
      },
    ],
  },
  "reference/standards/erc1155": {
    question: "How do several token IDs fit in one read or one transfer?",
    paths: [
      {
        label: "Read balances",
        summary: "Ask for one owner’s balances across several token IDs.",
        demo: {
          api: "Erc1155.balanceOfBatch(owners, ids)",
          moves: [
            ["queue", ["Alice", "Alice"], "Owners", "2"],
            ["pack", ["[3, 7]", "owners"], "Selector", "0x4e1273f4"],
            ["Node", "0x4e1273f4", "Balances", "0x…02…05"],
            ["decode", "0x…02…05", "Balances", "[2n, 5n]"],
          ],
        },
        names: ["Owner", "Group", "Call", "Decode"],
        steps: [
          [
            "Program",
            "Repeat `me` once per entry in `ids` to make the owners array.",
            "Repeat owner",
          ],
          [
            "Program",
            "Encode both arrays after the `balanceOfBatch` selector `0x4e1273f4`.",
            "balanceOfBatch",
          ],
          ["Node", "Run one `eth_call` on `ITEMS` for all owner and ID pairs.", "eth_call: ITEMS"],
          [
            "Program",
            "Decode one `bigint` per pair in the same order as `ids`.",
            "balances: bigint[]",
          ],
        ],
      },
      {
        label: "Transfer balances",
        summary: "Send several token amounts together and wait for one receipt.",
        demo: {
          api: "Erc1155.safeBatchTransferFrom",
          moves: [
            ["pack", ["IDs 3, 7", "amounts 2, 5"], "Items", "2 IDs"],
            ["pack", ["Alice", "Bob"], "To", "Bob"],
            ["Node", "2 IDs → Bob", "Tx", "0xa1…7e"],
            ["Node", "0xa1…7e", "Tx", "Mined #105"],
          ],
        },
        names: ["Encode", "Send", "Execute", "Receipt"],
        steps: [
          [
            "Program",
            "Pass `ids` and their matching `balances` to `safeBatchTransferFrom`.",
            "safeBatchTransferFrom",
          ],
          [
            "Program",
            "Give `Tx.send` one call to `ITEMS` moving the tokens from `me` to `TO`.",
            "Tx.send → ITEMS",
          ],
          [
            "Signer",
            "Submit one transaction for the whole list of IDs and amounts.",
            "One batch transfer",
          ],
          [
            "Program",
            "Wait for that transaction’s receipt, not one receipt per ID.",
            "Single receipt",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc20": {
    question: "Which parts of a token read or transfer reach the node?",
    paths: [
      {
        label: "Read USDC",
        summary: "Read the token’s symbol, decimals and raw balance together.",
        demo: {
          api: "Call.all → usdc.balanceOf(me)",
          moves: [
            ["queue", ["sym", "dec", "bal"], "Reads", "3"],
            ["pack", ["symbol", "decimals", "balanceOf"], "Payload", "aggregate3"],
            ["Node", "aggregate3", "Payload", "USDC · 6"],
            ["decode", "0x0f4240", "Balance", "1000000n"],
          ],
        },
        names: ["Reads", "Group", "Batch", "Balance"],
        steps: [
          [
            "Program",
            "Build `symbol()`, `decimals()` and `balanceOf(me)` as data for `USDC`.",
            "Three USDC reads",
          ],
          [
            "Program",
            "Run `Call.all` to encode the three compatible reads for Multicall3.",
            "Call.all",
          ],
          [
            "Node",
            "Execute `aggregate3` in one `eth_call` against the same state.",
            "Multicall3.aggregate3",
          ],
          [
            "Program",
            "Return `symbol`, `decimals` and the raw `balance` without scaling it.",
            "Raw token balance",
          ],
        ],
      },
      {
        label: "Send half",
        summary: "Sign a transfer for half the balance and decode the transfer log.",
        demo: {
          api: "usdc.transfer(TO, balance / 2n)",
          moves: [
            ["pack", ["1000000n", "÷ 2"], "Amount", "500000n"],
            ["sign", "500000n", "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "Tx", "0x9f…1a"],
            ["decode", "0x07a120", "Tx", "500000n"],
          ],
        },
        names: ["Amount", "Sign", "Hash", "Event"],
        steps: [
          ["Program", "Encode `usdc.transfer(TO, balance / 2n)`.", "balance / 2n"],
          [
            "Signer",
            "Prepare and sign the transfer locally with the configured key.",
            "Sign locally",
          ],
          [
            "Node",
            "Accept `eth_sendRawTransaction` and return a transaction hash.",
            "Transaction hash",
          ],
          [
            "Program",
            "Wait for the receipt, then decode `Erc20.Transfer` from its logs.",
            "Erc20.Transfer",
          ],
        ],
      },
      {
        label: "Extend locally",
        summary: "Add a definition to the standard without contacting the token.",
        demo: {
          api: "Contract.extend(Erc20, …)",
          moves: [
            ["pack", ["delegatee", "votes", "error"], "ABI", "3 entries"],
            ["pack", ["Erc20", "3 entries"], "New type", "Usdc"],
            ["store", "Usdc", "RPC", "0"],
          ],
        },
        names: ["Parse", "Extend", "Record"],
        steps: [
          [
            "Program",
            "Parse the signatures of two functions and of the token’s error.",
            "Abi.parse",
          ],
          [
            "Program",
            "Combine those definitions with `Erc20` using `Contract.extend`.",
            "Contract.extend",
          ],
          [
            "Program",
            "Keep the new `Usdc` contract without changing `Erc20` or asking a node.",
            "Usdc definitions",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc4626": {
    question: "How do approval and deposit turn USDC into vault shares?",
    paths: [
      {
        label: "Local key",
        summary: "Sign the approval and deposit separately, then read the minted shares.",
        demo: {
          api: "Tx.send → approve + deposit",
          moves: [
            ["queue", ["approve", "deposit"], "Calls", "2"],
            ["Node", "raw nonce 7", "Approve", "0xa1…7e"],
            ["Node", "raw nonce 8", "Deposit", "0xd8…4b"],
            ["Node", "2 receipts", "Calls", "2 mined"],
            ["decode", "100 assets", "Deposit", "90 shares"],
          ],
        },
        names: ["Plan", "Approve", "Deposit", "Receipts", "Decode"],
        steps: [
          [
            "Program",
            "Prepare `approve(VAULT, balance)` followed by `deposit(balance, me)`.",
            "Approve → deposit",
          ],
          [
            "Signer",
            "Sign and broadcast the approval with `eth_sendRawTransaction`.",
            "Broadcast approval",
          ],
          [
            "Signer",
            "Sign and broadcast the deposit separately at the next nonce.",
            "Deposit: next nonce",
          ],
          ["Program", "Wait for both receipts before collecting their logs.", "Two receipts"],
          [
            "Program",
            "Decode `Erc20.Transfer` for both the assets moved and the shares minted.",
            "Assets + shares",
          ],
        ],
      },
      {
        label: "Atomic wallet",
        summary: "Let a wallet submit both calls together and track the batch to its receipts.",
        demo: {
          api: "Tx.send → wallet_sendCalls",
          moves: [
            ["Wallet", "capabilities", "Atomic", "true"],
            ["pack", ["approve", "deposit"], "Batch", "2 calls"],
            ["Wallet", "send + poll", "Batch", "0xa1…7e"],
            ["Node", "0xa1…7e", "Batch", "Mined #105"],
            ["decode", "100 assets", "Minted", "90 shares"],
          ],
        },
        names: ["Check", "Submit", "Poll", "Receipts", "Shares"],
        steps: [
          [
            "Wallet",
            "Report support for atomic calls on this account and chain.",
            "Atomic support",
          ],
          [
            "Program",
            "Send approval and deposit together with `wallet_sendCalls`.",
            "wallet_sendCalls",
          ],
          [
            "Wallet",
            "Return a batch ID, then report inclusion via `wallet_getCallsStatus`.",
            "wallet_getCallsStatus",
          ],
          [
            "Node",
            "Return receipts for the transaction hashes reported by the wallet.",
            "Fetch receipts",
          ],
          [
            "Program",
            "Decode the transfer logs to see the shares minted to `me`.",
            "Shares minted",
          ],
        ],
      },
    ],
  },
  "reference/standards/erc721": {
    question: "How do the arguments select the NFT transfer to send?",
    paths: [
      {
        label: "Three arguments",
        summary: "Select the transfer overload with no extra data.",
        demo: {
          api: "Erc721.safeTransferFrom(me, TO, 1n)",
          moves: [
            ["pack", ["me", "TO", "1n"], "Token", "#1"],
            ["select", ["3 args", "4 args"], "Overload", "3 args"],
            ["Node", "0x42842e0e", "Tx", "0xa1…7e"],
            ["Node", "0xa1…7e", "Tx", "Mined #105"],
          ],
        },
        names: ["Inputs", "Select", "Submit", "Receipt"],
        steps: [
          [
            "Program",
            "Pass `me`, `TO` and `tokenId` to `Erc721.safeTransferFrom`.",
            "me · TO · tokenId",
          ],
          [
            "Program",
            "Select the three-argument function locally, without a `bytes` field.",
            "Three-arg overload",
          ],
          ["Signer", "Submit the encoded call to `NFT` when `Tx.send` runs.", "Submit transfer"],
          [
            "Program",
            "Read `receipt.blockNumber` once the transfer is mined.",
            "receipt.blockNumber",
          ],
        ],
      },
      {
        label: "With data",
        summary: "Add `0x1234` to select the four-argument transfer.",
        demo: {
          api: "Erc721.safeTransferFrom → 0x1234",
          moves: [
            ["pack", ["token 1", "0x1234"], "Data", "0x1234"],
            ["select", ["3 args", "4 args"], "Overload", "4 args"],
            ["pack", ["0xb88d4fde", "0x1234"], "Transfer", "Encoded"],
            ["Node", "0xb88d4fde", "Transfer", "0x9f…1a"],
          ],
        },
        names: ["Data", "Select", "Encode", "Send"],
        steps: [
          ["Program", "Pass `0x1234` as the fourth argument for token `1n`.", "data: 0x1234"],
          [
            "Program",
            "Select `safeTransferFrom(address,address,uint256,bytes)` locally.",
            "Four-arg overload",
          ],
          ["Program", "Encode the selector and all four arguments for `NFT`.", "Encode calldata"],
          [
            "Signer",
            "Submit one transfer with the extra data for the recipient.",
            "Transfer with data",
          ],
        ],
      },
      {
        label: "Read owner",
        summary: "Ask the NFT contract who owns token 1.",
        demo: {
          api: "Erc721.ownerOf(1n)",
          moves: [
            ["pack", ["0x6352211e", "1n"], "Token", "#1"],
            ["Node", "0x6352…01", "Reply", "0x00…2266"],
            ["decode", "0x00…2266", "Owner", "0xf39f…2266"],
          ],
        },
        names: ["Describe", "Call", "Owner"],
        steps: [
          [
            "Program",
            "Encode `ownerOf(1n)` as selector `0x6352211e` and the token ID.",
            "ownerOf(1n)",
          ],
          ["Node", "Run `eth_call` on `NFT` without signing a transaction.", "eth_call: NFT"],
          [
            "Program",
            "Decode the owner’s address without transferring the token.",
            "Owner address",
          ],
        ],
      },
    ],
  },
  "reference/testing/place-multicall3": {
    question: "How can a test put Multicall3 on Anvil without a deployment?",
    paths: [
      {
        label: "Place the code",
        summary: "Install Multicall3 directly at its expected address on Anvil.",
        demo: {
          api: "AnvilNode.placeMulticall3()",
          moves: [
            ["store", "0xcA11…CA11", "At", "0xcA11…CA11"],
            ["Anvil", "setCode", "Code", "Installed"],
            ["test", ["head 104", "head 104"], "Blocks", "0 new"],
            ["store", "nonce 0", "Blocks", "0 mined"],
          ],
        },
        names: ["Address", "Set", "Install", "Result"],
        steps: [
          [
            "Program",
            "Choose the usual Multicall3 address or the supplied `at` address.",
            "Multicall3 address",
          ],
          [
            "Transport",
            "Send `anvil_setCode` with the address and Multicall3 runtime bytes.",
            "anvil_setCode",
          ],
          [
            "Node",
            "Write the code directly without mining a block or consuming a nonce.",
            "Install bytecode",
          ],
          [
            "Program",
            "Return from `placeMulticall3` with no transaction to wait for.",
            "No deployment",
          ],
        ],
      },
      {
        label: "Read through it",
        summary: "Use the installed code to combine two token reads.",
        demo: {
          api: "Call.all → Multicall3",
          moves: [
            ["store", "0xcA11…CA11", "At", "0xcA11…CA11"],
            ["pack", ["symbol", "balanceOf"], "Reads", "2"],
            ["Anvil", "aggregate3", "Result", "0x…2a"],
            ["decode", "0x…2a", "Result", "TKN · 42n"],
          ],
        },
        names: ["Setup", "Group", "Read", "Decode"],
        steps: [
          [
            "Program",
            "Point the reader’s `multicall` option at the address just set.",
            "Set multicall",
          ],
          ["Program", "Group `symbol()` and `balanceOf(user)` with `Call.all`.", "Call.all"],
          [
            "Node",
            "Run both reads in one `eth_call` to Multicall3 without a state override.",
            "One eth_call",
          ],
          ["Program", "Decode the results under `symbol` and `balance`.", "symbol + balance"],
        ],
      },
    ],
  },
  "reference/testing/place-safe": {
    question: "How can a test make a Safe on an Anvil that has no contract?",
    paths: [
      {
        label: "Publish the contracts",
        summary: "Each goes where Safe published it on public chains.",
        demo: {
          api: "AnvilNode.placeSafe(read)",
          moves: [
            ["hash", "7 contracts", "Code", "Its address"],
            ["Anvil", "setCode", "Factory", "Installed"],
            ["Anvil", "publish", "Blocks", "7 mined"],
          ],
        },
        names: ["Code", "Factory", "Result"],
        steps: [
          [
            "Program",
            "Read each contract from the package of Safe, and check that it gives the address of Safe.",
            "read(contract)",
          ],
          ["Node", "Write the code of the factory Safe publishes with.", "anvil_setCode"],
          ["Node", "Publish each contract that is missing.", "eth_sendTransactionSync"],
        ],
      },
    ],
  },
  "reference/testing/place-delegate": {
    question: "How can a key batch on an Anvil that has no contract?",
    paths: [
      {
        label: "Place the code",
        summary: "Write the contract at the address it has on public chains.",
        demo: {
          api: "AnvilNode.placeDelegate()",
          moves: [
            ["store", "0xe6ca…555b", "At", "0xe6ca…555b"],
            ["Anvil", "setCode", "Code", "Installed"],
            ["store", "nonce 0", "Blocks", "0 mined"],
          ],
        },
        names: ["Address", "Set", "Result"],
        steps: [
          ["Program", "Take the address of `Delegation.simple7702`.", "simple7702"],
          ["Node", "Write the code without mining a block or using a nonce.", "anvil_setCode"],
          ["Program", "Go on with no transaction to wait for.", "No deployment"],
        ],
      },
      {
        label: "Batch through it",
        summary: "Two calls from a key are one transaction.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "eth_getCode", "Contract", "There"],
            ["pack", ["approve", "deposit"], "Batch", "0x34fcd5be…"],
            ["sign", "nonce 1", "Batch", "Signed"],
            ["Node", "0x04…", "Receipt", "1 for both"],
          ],
        },
        names: ["Code", "Encode", "Sign", "Send"],
        steps: [
          ["Node", "Say that the contract is on this chain.", "eth_getCode"],
          ["Program", "Encode the calls as one call of the account to itself.", "One call"],
          ["Signer", "Sign that the account runs the contract.", "Authorization"],
          ["Node", "Take the batch and the authorization together.", "Type eip7702"],
        ],
      },
    ],
  },
  "reference/testing/reorg": {
    question: "What happens to the payment when Anvil replaces its block?",
    paths: [
      {
        label: "Replace one block",
        summary: "Roll back a block, mine a replacement and look up the old receipt.",
        demo: {
          api: "AnvilNode.reorg(1)",
          moves: [
            ["Anvil", "head #105", "Time", "1000s"],
            ["Anvil", "rollback 1", "Head", "#104"],
            ["Anvil", "set time", "Time", "1001s"],
            ["fork", ["104", "105a", "105b"], "Head", "#105b"],
            ["Anvil", "0x9f…1a", "Receipt", "null"],
          ],
        },
        names: ["Head", "Rollback", "Time", "Mine", "Check"],
        steps: [
          [
            "Program",
            "Read the latest block’s timestamp after the payment is mined.",
            "Head timestamp",
          ],
          ["Node", "Remove that block with `anvil_rollback(1)`.", "anvil_rollback(1)"],
          [
            "Node",
            "Set the next timestamp to one second after the old head’s timestamp.",
            "Timestamp + 1s",
          ],
          [
            "Node",
            "Mine one empty block at the same height with a different hash.",
            "anvil_mine(1)",
          ],
          [
            "Program",
            "Look up `receipt.transactionHash` again and get `null` for its receipt.",
            "Receipt: null",
          ],
        ],
      },
      {
        label: "Mine it again",
        summary: "Resubmit the original signed bytes after a rollback and compare hashes.",
        demo: {
          api: "Eth.sendRawTransaction(raw)",
          moves: [
            ["Anvil", "0x9f…1a", "Raw", "0x02…ab"],
            ["fork", ["104", "105a", "105b"], "Payment", "Dropped"],
            ["Anvil", "0x02…ab", "Hash", "0x9f…1a"],
            ["chain", ["104", "105b", "106"], "Payment", "Mined #106"],
          ],
        },
        names: ["Bytes", "Drop", "Resend", "Hash"],
        steps: [
          [
            "Program",
            "Before the reorg, save the bytes with `Eth.getRawTransactionByHash`.",
            "Save signed bytes",
          ],
          [
            "Node",
            "Replace the block without returning the payment to the pending pool.",
            "Payment dropped",
          ],
          [
            "Program",
            "Resubmit the saved bytes with `Eth.sendRawTransaction`.",
            "eth_sendRawTransaction",
          ],
          [
            "Node",
            "Return the same transaction hash and mine the payment in another block.",
            "Same transaction hash",
          ],
        ],
      },
    ],
  },
  "reference/testing/test-signer": {
    question: "How does TestSigner send a transaction without a private key?",
    paths: [
      {
        label: "One transfer",
        summary: "Send from Alice’s unlocked test account and verify the sender.",
        demo: {
          api: "TestSigner → Tx.send",
          moves: [
            ["select", ["Alice", "Bob"], "From", "Alice"],
            ["Anvil", "1 wei → Bob", "Gas", "21000n"],
            ["Anvil", "send 1 wei", "Hash", "0xa1…7e"],
            ["test", ["receipt.from", "Alice"], "From", "Alice ✓"],
          ],
        },
        names: ["Sender", "Estimate", "Submit", "Receipt"],
        steps: [
          [
            "Signer",
            "Select the first configured account, `alice`, for the transfer to `bob`.",
            "Sender: alice",
          ],
          [
            "Node",
            "Estimate gas for the `1n` wei transfer since no limit was supplied.",
            "eth_estimateGas",
          ],
          [
            "Node",
            "Sign as the unlocked `alice` and return `eth_sendTransaction`’s hash.",
            "eth_sendTransaction",
          ],
          [
            "Program",
            "Wait for the receipt and check that `receipt.from` is `alice`.",
            "receipt.from: alice",
          ],
        ],
      },
      {
        label: "Estimate reverts",
        summary: "See how a failed gas estimate becomes a transaction failure.",
        demo: {
          api: "TestSigner → Tx.submit",
          moves: [
            ["Anvil", "estimateGas", "Estimate", "0x08c3…", true],
            ["decode", "0x08c3…", "Error", "Reverted", true],
            ["decode", "Reverted", "Error", "TxReverted", true],
          ],
        },
        names: ["Estimate", "Reason", "Revert"],
        steps: [
          ["Node", "Report a revert during `eth_estimateGas`.", "Estimate reverts"],
          [
            "Signer",
            "Fail with `Signer.Estimate.Reverted` and keep the revert data.",
            "EstimateReverted",
          ],
          [
            "Program",
            "Catch `TxReverted` from `Tx.submit` before any transaction goes out.",
            "TxReverted",
          ],
        ],
      },
      {
        label: "Atomic batch",
        summary: "Temporarily install code to run several calls as one test transaction.",
        demo: {
          api: "TestSigner → atomic batch",
          moves: [
            ["pack", ["call A", "call B"], "Self-call", "2 calls"],
            ["Anvil", "estimateGas", "Gas", "65000n"],
            ["Anvil", "setCode", "Code", "Batch"],
            ["Anvil", "send to self", "Self-call", "0xa1…7e"],
            ["Anvil", "restore code", "Code", "0x"],
          ],
        },
        names: ["Pack", "Gas", "Install", "Submit", "Restore"],
        steps: [
          [
            "Signer",
            "With atomic support, pack the calls into a transaction to self.",
            "Pack self-call",
          ],
          [
            "Node",
            "Estimate gas with the batch code supplied as a state override.",
            "Gas with override",
          ],
          [
            "Signer",
            "Save the account’s code and install batch code with `anvil_setCode`.",
            "anvil_setCode",
          ],
          [
            "Signer",
            "Use the hash from `eth_sendTransaction` as the batch handle’s `id`.",
            "Hash → handle",
          ],
          [
            "Signer",
            "Restore the code once a status check finds no pending batch.",
            "Restore code",
          ],
        ],
      },
    ],
  },
  "reference/testing/profiles": {
    question: "What does an app see when the wallet is not the one EIP-5792 describes?",
    paths: [
      {
        label: "Ambire",
        summary: "Send a batch without a `from`, and meet the refusal of Ambire.",
        demo: {
          api: "TestWallet.make({ …, like: ambire })",
          moves: [
            ["store", "ambire", "Like", "ambire"],
            ["Wallet", "calls, no from", "Error", "4100", true],
            ["Wallet", "calls + from", "Batch", "sent"],
          ],
        },
        names: ["Pick", "Refuse", "Send"],
        steps: [
          [
            "Program",
            "Make a `TestWallet` with `like: TestWallet.profiles.ambire`.",
            "like Ambire",
          ],
          ["Wallet", "Refuse a batch that names no `from` with code `4100`.", "4100: no from"],
          [
            "Wallet",
            "Take the same batch with its `from`, and answer with an id of Ambire’s shape.",
            "Batch taken",
          ],
        ],
      },
      {
        label: "Rabby",
        summary: "Ask what Rabby can batch, and go on without an answer.",
        demo: {
          api: "TestWallet.make({ …, like: rabby })",
          moves: [
            ["store", "rabby", "Like", "rabby"],
            ["Wallet", "getCapabilities", "Error", "-32601", true],
            ["test", ["steps", "2"], "Steps", "2"],
          ],
        },
        names: ["Pick", "Ask", "Plan"],
        steps: [
          ["Program", "Make a `TestWallet` with `like: TestWallet.profiles.rabby`.", "like Rabby"],
          [
            "Wallet",
            "Answer `-32601` to `wallet_getCapabilities`: Rabby has no EIP-5792.",
            "No EIP-5792",
          ],
          ["Program", "`Tx.plan` gives one signature per payment: two for two.", "One by one"],
        ],
      },
    ],
  },
  "reference/testing/test-coinbase": {
    question: "What reaches the node when a test plays the wallet?",
    paths: [
      {
        label: "Approved",
        summary: "Open the popup of the test, approve, and send on the node.",
        demo: {
          api: "TestCoinbase → coinbase.layer",
          moves: [
            ["Wallet", "1 wei → Bob", "Reply", "Approved"],
            ["Anvil", "eth_sendTransaction", "Tx", "0xa1…7e"],
            ["test", ["opened", "2"], "Popups", "2 ✓"],
          ],
        },
        names: ["Approve", "Send", "Count"],
        steps: [
          ["Wallet", "Open the sealed request and approve it.", "Approve transfer"],
          ["Node", "Sign and send as the account of the user.", "eth_sendTransaction"],
          ["Program", "Check `opened`: one popup to connect, one to send.", "Count popups"],
        ],
      },
      {
        label: "Closed",
        summary: "Close the popup before the user answers.",
        demo: {
          api: "TestCoinbase → coinbase.close",
          moves: [
            ["Wallet", "personal_sign", "Reply", "Waiting"],
            ["Wallet", "close", "Reply", "4001", true],
          ],
        },
        names: ["Hold", "Close"],
        steps: [
          ["Wallet", "Hold `personal_sign`, which is in `silent`.", "silent"],
          ["Wallet", "Say `PopupUnload`. The request fails with `4001`.", "PopupUnload"],
        ],
      },
    ],
  },
  "reference/testing/test-wallet": {
    question: "Which wallet requests reach the test node?",
    paths: [
      {
        label: "Approved",
        summary: "Approve a payment in the test wallet and check who sent it.",
        demo: {
          api: "TestWallet → wallet.provider",
          moves: [
            ["pack", ["Bob", "1 wei"], "Value", "1 wei"],
            ["Wallet", "approve?", "From", "Alice"],
            ["Anvil", "1 wei → Bob", "Tx", "0xa1…7e"],
            ["test", ["tx.from", "Alice"], "From", "Alice ✓"],
          ],
        },
        names: ["Payment", "Approve", "Send", "Verify"],
        steps: [
          ["Program", "Ask `wallet.provider` to send `1n` wei to `bob`.", "1 wei → bob"],
          [
            "Wallet",
            "Select `alice` and accept the request under the default approval rule.",
            "Approve transfer",
          ],
          [
            "Node",
            "Handle `eth_sendTransaction` by signing and sending as `alice`.",
            "eth_sendTransaction",
          ],
          [
            "Program",
            "Use the returned hash to check that `alice` sent the transaction.",
            "Verify sender",
          ],
        ],
      },
      {
        label: "Rejected",
        summary: "Reject the request before it reaches Anvil and verify the nonce.",
        demo: {
          api: "TestWallet.make({ …, approve: … })",
          moves: [
            ["store", "false", "Approve", "false"],
            ["Wallet", "1 wei → Bob", "Reply", "4001", true],
            ["test", ["nonce 0", "expected 0"], "Nonce", "0"],
          ],
        },
        names: ["Refuse", "Reject", "Check"],
        steps: [
          [
            "Program",
            "Give an `approve` that answers `false` for `eth_sendTransaction`.",
            "approve: false",
          ],
          [
            "Wallet",
            "Reject the transfer with code `4001` without forwarding it to Anvil.",
            "Rejected: 4001",
          ],
          [
            "Program",
            "Catch `UserRejectedRequest` and check that `alice` still has nonce 0.",
            "Nonce stays 0",
          ],
        ],
      },
      {
        label: "Batch",
        summary: "Track a simulated wallet batch from submission to its receipt.",
        demo: {
          api: "TestWallet → wallet_sendCalls",
          moves: [
            ["Wallet", "sendCalls", "Batch", "Approved"],
            ["Anvil", "setCode", "Code", "Batch"],
            ["Anvil", "send to self", "Batch", "0xa1…7e"],
            ["Wallet", "status?", "Status", "Mined"],
            ["Wallet", "0xa1…7e", "Status", "200 ✓"],
          ],
        },
        names: ["Submit", "Install", "Execute", "Poll", "Receipt"],
        steps: [
          [
            "Wallet",
            "Approve `wallet_sendCalls` for an account that supports atomic calls.",
            "wallet_sendCalls",
          ],
          [
            "Wallet",
            "Save the account’s original code and install the batch code on Anvil.",
            "Install batch code",
          ],
          [
            "Node",
            "Execute the packed calls in one transaction from the account to itself.",
            "Atomic self-call",
          ],
          [
            "Program",
            "Ask for `wallet_getCallsStatus` with the returned ID.",
            "wallet_getCallsStatus",
          ],
          [
            "Wallet",
            "Restore the code for this mined batch and return `200` with a receipt.",
            "200 + receipt",
          ],
        ],
      },
    ],
  },
  "reference/transport/chains": {
    question: "When does selecting Base open a connection or send a request?",
    paths: [
      {
        label: "First use",
        summary: "Select Base and read its height, which is given once the chain is verified.",
        demo: {
          api: "Transport.chains → Transport.on(base)",
          moves: [
            ["pack", ["mainnet", "Base"], "Built", "0"],
            ["select", ["mainnet", "Base"], "Built", "Base"],
            ["Base", "blockNumber + chainId", "Height", "0x69"],
            ["test", ["0x2105", "8453"], "Chain", "Base"],
            ["decode", "0x69", "Height", "105n"],
          ],
        },
        names: ["Register", "Select", "Read", "Verify", "Decode"],
        steps: [
          [
            "Program",
            "Register mainnet and Base without building either transport yet.",
            "Transport.chains",
          ],
          [
            "Program",
            "Use `Transport.on(base)` to build Base’s public HTTP transport.",
            "Transport.on(base)",
          ],
          [
            "Node",
            "Receive `eth_blockNumber`, with `eth_chainId` beside it the first time.",
            "eth_blockNumber",
          ],
          [
            "Transport",
            "Give the height once `0x2105` is known to be Base. The question is not asked again.",
            "eth_chainId: 0x2105",
          ],
          ["Program", "Decode the height for `onBase`.", "onBase: bigint"],
        ],
      },
      {
        label: "Reuse",
        summary: "Select Base a second time and reuse the initialized transport.",
        demo: {
          api: "Transport.on(8453)",
          moves: [
            ["store", "8453", "Target", "Base"],
            ["select", ["mainnet", "Base"], "Cached", "Base"],
            ["decode", "0x2105", "Chain", "8453"],
          ],
        },
        names: ["Select", "Reuse", "Chain"],
        steps: [
          ["Program", "Select `Transport.on(8453)` again in the same layer.", "Transport.on(8453)"],
          [
            "Transport",
            "Supply the existing Base transport without another chain check.",
            "Reuse transport",
          ],
          ["Program", "Read `Transport.chainId` as `8453` without a request.", "Chain ID: 8453"],
        ],
      },
      {
        label: "Unknown ID",
        summary: "Handle a wallet chain that has no configured transport.",
        demo: {
          api: "Transport.on(10)",
          moves: [
            ["store", "OP Mainnet", "Target", "10"],
            ["test", ["10", "1 or 8453"], "Match", "None", true],
            ["store", "None", "Height", "undefined"],
          ],
        },
        names: ["Chain", "Unknown", "Recover"],
        steps: [
          [
            "Program",
            "Pass a wallet’s `chainId` to `Transport.on` in `heightOf`.",
            "Wallet chain ID",
          ],
          [
            "Service",
            "Find no entry for that ID and fail with `TransportUnknownChain`.",
            "TransportUnknownChain",
          ],
          [
            "Program",
            "Catch the error and return `undefined` without asking either node.",
            "Return undefined",
          ],
        ],
      },
    ],
  },
  "reference/transport/fallback": {
    question: "Which node handles the request if the first one fails?",
    paths: [
      {
        label: "Fallback",
        summary: "Send a rate-limited read to a backup while the first node cools down.",
        demo: {
          api: "Transport.fallback → Eth.blockNumber",
          moves: [
            ["store", "blockNumber", "Route", "Primary"],
            ["Primary", "blockNumber", "Reply", "Limited", true],
            ["select", ["30s cooldown", "Backup"], "Route", "Backup"],
            ["Backup", "blockNumber", "Reply", "0x69"],
            ["decode", "0x69", "Height", "105n"],
          ],
        },
        names: ["Request", "Limit", "Cooldown", "Backup", "Decode"],
        steps: [
          [
            "Transport",
            "Ask the first available Base node for `eth_blockNumber`.",
            "eth_blockNumber",
          ],
          ["Node", "Refuse the request with `RateLimited`.", "RateLimited"],
          [
            "Transport",
            "Put that node last for 30 seconds by default and try the public node.",
            "30s cooldown",
          ],
          [
            "Node",
            "Return the height, and confirm Base with `eth_chainId` beside it on first use.",
            "Backup node height",
          ],
          [
            "Program",
            "Receive the height from the backup as the result of the original read.",
            "Decode height",
          ],
        ],
      },
      {
        label: "Revert",
        summary: "Return the contract’s revert without trying another node.",
        demo: {
          api: "Transport.fallback → eth_call",
          moves: [
            ["store", "eth_call", "Route", "Primary"],
            ["Primary", "deposit(100)", "Reply", "Reverted", true],
            ["store", "Reverted", "Retries", "0", true],
          ],
        },
        names: ["Request", "Revert", "Stop"],
        steps: [
          ["Transport", "Send `eth_call` to the first ready member.", "eth_call"],
          ["Node", "Report `ExecutionReverted` for the contract call.", "ExecutionReverted"],
          [
            "Transport",
            "Return the revert under the default policy without trying another node.",
            "No fallback",
          ],
        ],
      },
      {
        label: "Weighted",
        summary: "Pick a first node by weight, then retry in list order.",
        demo: {
          api: "Transport.fallback → weights 3:1",
          moves: [
            ["select", ["Primary", "Backup"], "First", "Primary"],
            ["Primary", "blockNumber", "Reply", "Timeout", true],
            ["Backup", "blockNumber", "Reply", "0x69"],
            ["decode", "0x69", "Height", "105n"],
          ],
        },
        names: ["Weights", "Failure", "Switch", "Reply"],
        steps: [
          [
            "Transport",
            "Draw the first node using weights `3` and `1` when both are ready.",
            "Weights 3:1",
          ],
          ["Node", "Report a retryable failure on the chosen node.", "Retryable failure"],
          [
            "Transport",
            "Try the other node in list order instead of drawing again.",
            "Next listed node",
          ],
          ["Program", "Receive the other node’s answer if it succeeds.", "Backup response"],
        ],
      },
      {
        label: "Custom",
        summary: "Route the request according to its method.",
        demo: {
          api: "Transport.fallback → route",
          moves: [
            ["select", ["public", "protect"], "Route", "protect"],
            ["Relay", "0x02…ab", "Hash", "0x9f…1a"],
            ["store", "0x9f…1a", "Retries", "0"],
          ],
        },
        names: ["Inspect", "Route", "Result"],
        steps: [
          [
            "Program",
            "Inspect `request.method` in the Optimism example’s `route` function.",
            "Inspect method",
          ],
          [
            "Transport",
            "Route `eth_sendRawTransaction` to the private member, `protect`.",
            "Private RPC",
          ],
          [
            "Program",
            "Return that member’s result without automatic fallback or cooldown.",
            "Return route result",
          ],
        ],
      },
    ],
  },
  "reference/transport/from-layer": {
    question: "How can the Base example return a block height without a network?",
    paths: [
      {
        label: "Canned answers",
        summary: "Supply fixed chain and block responses for a test.",
        demo: {
          api: "Transport.fromLayer(Canned)",
          moves: [
            ["pack", ["Base", "Canned"], "Target", "Mock"],
            ["store", "blockNumber", "Read", "Ready"],
            ["Mock", "eth_chainId", "Chain", "0x2105"],
            ["Mock", "blockNumber", "Read", "0x10"],
            ["decode", "0x10", "Read", "16n"],
          ],
        },
        names: ["Build", "Read", "Verify", "Reply", "Decode"],
        steps: [
          ["Program", "Attach `Canned` to Base with `Transport.fromLayer`.", "Transport.fromLayer"],
          ["Program", "Run `Call.blockNumber` on the transport.", "Call.blockNumber"],
          [
            "Service",
            "Answer `eth_chainId`, which the first request takes with it, with `0x2105`.",
            "eth_chainId: 0x2105",
          ],
          [
            "Service",
            "Return `0x10` for `eth_blockNumber` from the same table.",
            "Mock reply: 0x10",
          ],
          ["Program", "Decode the mock reply as `16n`, just like a node reply.", "0x10 → 16n"],
        ],
      },
      {
        label: "Missing method",
        summary: "Ask for a method that the mock does not implement.",
        demo: {
          api: "Transport.fromLayer(Canned)",
          moves: [
            ["store", "eth_getCode", "Read", "getCode"],
            ["Mock", "eth_getCode", "RPC", "-32601", true],
            ["decode", "-32601", "Error", "No method", true],
          ],
        },
        names: ["Request", "Error", "Map"],
        steps: [
          ["Program", "Run a request whose method has no entry in `answers`.", "Missing method"],
          ["Service", "Reject the request with `RpcError` code `-32601`.", "RpcError: -32601"],
          [
            "Program",
            "Receive `MethodNotFound` without asking the public node of Base.",
            "MethodNotFound",
          ],
        ],
      },
    ],
  },
  "reference/transport/http": {
    question: "Which node does `Transport.http()` ask when it is given no URL?",
    paths: [
      {
        label: "The chain’s",
        summary: "Read the height of Ethereum from the first URL of its `rpc.http`.",
        demo: {
          api: "Transport.http()",
          moves: [
            ["store", "rpc.http[0]", "Node", "reth.rs"],
            ["Mainnet", "blockNumber + chainId", "Replies", "0x1977d6c · 0x1"],
            ["decode", "0x1977d6c", "Height", "26705260n"],
          ],
        },
        names: ["Build", "Read", "Height"],
        steps: [
          [
            "Program",
            "Build the layer. The URL is the first one that the chain names, and nothing is sent.",
            "mainnet.rpc.http[0]",
          ],
          [
            "Node",
            "Answer the read, and `eth_chainId` beside it. Somebody else runs this node.",
            "ethereum.reth.rs",
          ],
          ["Program", "Receive the height, now that the chain is the right one.", "26705260n"],
        ],
      },
      {
        label: "None",
        summary: "Build the layer of a chain whose `rpc.http` is empty.",
        demo: {
          api: "Transport.http()",
          moves: [
            ["store", "rpc.http[0]", "Node", "None", true],
            ["test", ["node", "none"], "Layer", "Fails", true],
          ],
        },
        names: ["Look", "Fail"],
        steps: [
          ["Program", "Look for the first URL of `rpc.http`, and find none.", "rpc.http: []"],
          [
            "Program",
            "Fail the layer with `TransportUnknownChain`, which says to give a URL. Nothing is sent.",
            "TransportUnknownChain",
          ],
        ],
      },
    ],
  },
  "reference/transport/layer": {
    question: "What must the node tell the layer before a read is answered?",
    paths: [
      {
        label: "Matching ID",
        summary: "Read Base’s height, given once its chain ID is verified.",
        demo: {
          api: "Transport.layer(chain)",
          moves: [
            ["store", "Base", "Expected", "8453"],
            ["Node", "blockNumber + chainId", "Height", "0x69"],
            ["test", ["8453", "8453"], "Chain", "Base"],
            ["decode", "0x69", "Height", "105n"],
          ],
        },
        names: ["Build", "Read", "Check", "Height"],
        steps: [
          [
            "Program",
            "Build the layer with Base’s ID, block time and Multicall3 address. Nothing is sent.",
            "Transport.layer(chain)",
          ],
          [
            "Node",
            "Receive `eth_blockNumber`, the first read, with `eth_chainId` beside it.",
            "Two requests at once",
          ],
          [
            "Transport",
            "Compare `0x2105` with Base’s ID, `8453`. The node is not asked again.",
            "0x2105 → 8453",
          ],
          ["Program", "Receive the height, now that the chain is the right one.", "105n"],
        ],
      },
      {
        label: "Wrong ID",
        summary: "Reject the endpoint when it reports Ethereum instead of Base.",
        demo: {
          api: "Transport.layer(chain)",
          moves: [
            ["store", "Base", "Expected", "8453"],
            ["Node", "blockNumber + chainId", "Replies", "0x69 · 0x1"],
            ["test", ["1", "8453"], "Chain", "Mismatch", true],
          ],
        },
        names: ["Build", "Read", "Reject"],
        steps: [
          ["Program", "Build the layer for Base. Nothing is sent.", "Transport.layer(chain)"],
          [
            "Node",
            "Answer the read, and `0x1` to `eth_chainId`: this is Ethereum mainnet.",
            "Mainnet: 0x1",
          ],
          [
            "Transport",
            "Fail the read with `TransportError`. The height of mainnet is not given.",
            "TransportError",
          ],
        ],
      },
      {
        label: "No answer",
        summary: "Read from a node that is away for a second: the read is asked again.",
        demo: {
          api: "Transport.layer(chain)",
          moves: [
            ["Node", "blockNumber + chainId", "Replies", "None", true],
            ["wait", "250 ms", "Tries left", "2"],
            ["Node", "blockNumber + chainId", "Replies", "0x69 · 0x2105"],
          ],
        },
        names: ["Failure", "Wait", "Again"],
        steps: [
          [
            "Transport",
            "Send the first read and `eth_chainId`, and find the node unreachable.",
            "Node unreachable",
          ],
          [
            "Transport",
            "Wait about 250 ms, the first pause of `Transport.Retries`.",
            "Transport.Retries",
          ],
          [
            "Node",
            "Answer both. The height is given, and the program saw no failure.",
            "eth_blockNumber",
          ],
        ],
      },
    ],
  },
  "reference/transport/measured": {
    question: "How does a request’s outcome change its span and metrics?",
    paths: [
      {
        label: "Success",
        summary: "Measure a successful request for the block height.",
        demo: {
          api: "Transport.measured → Eth.blockNumber",
          moves: [
            ["wait", "Start timer", "Span", "Open"],
            ["Base", "blockNumber", "Reply", "0x69"],
            ["store", "24 ms", "Span", "ok · 24 ms"],
            ["decode", "0x69", "Height", "105n"],
          ],
        },
        names: ["Span", "Request", "Success", "Result"],
        steps: [
          [
            "Transport",
            "Open the span `transport eth_blockNumber` for Base on `base.example`.",
            "Open client span",
          ],
          ["Node", "Answer the unchanged `eth_blockNumber` request.", "eth_blockNumber"],
          [
            "Transport",
            "Count the request and record its duration with `outcome: ok`.",
            "outcome: ok",
          ],
          ["Program", "Receive the same block height as without the wrap.", "Block height"],
        ],
      },
      {
        label: "RPC failure",
        summary: "Record the RPC error code and pass the failure back to the caller.",
        demo: {
          api: "Transport.measured → eth_call",
          moves: [
            ["wait", "eth_call", "Span", "Open"],
            ["Base", "eth_call", "Code", "3", true],
            ["store", "12 ms", "Span", "Failure"],
            ["pack", ["RpcError", "3"], "Errors", "1"],
            ["decode", "code 3", "Code", "RpcError 3", true],
          ],
        },
        names: ["Span", "Error", "Outcome", "Tag", "Return"],
        steps: [
          [
            "Transport",
            "Start a `transport eth_call` span without the URL or arguments.",
            "transport eth_call",
          ],
          ["Node", "Answer with an RPC error, code `3`.", "RpcError: 3"],
          ["Transport", "Count and time the request with `outcome: failure`.", "outcome: failure"],
          [
            "Transport",
            "Count the failure and tag the span with `RpcError` and `error.code: 3`.",
            "Tag error.code",
          ],
          ["Program", "Receive the original `RpcError`.", "Propagate RpcError"],
        ],
      },
      {
        label: "Interrupted",
        summary: "Interrupt a running request and see which outcome the span records.",
        demo: {
          api: "Transport.measured → interrupt",
          moves: [
            ["wait", "Start timer", "Span", "Open"],
            ["wait", "Cancel at 8ms", "Span", "Interrupted", true],
            ["store", "8 ms", "Errors", "0"],
          ],
        },
        names: ["Start", "Cancel", "Outcome"],
        steps: [
          ["Transport", "Start timing the outgoing request inside its client span.", "Start timer"],
          ["Program", "Interrupt the waiting fiber before the node answers.", "Interrupt fiber"],
          [
            "Transport",
            "Count and time the request as `interrupted` without counting a failure.",
            "outcome: interrupted",
          ],
        ],
      },
    ],
  },
  "reference/transport/measured-subscriptions": {
    family: "exchange",
    question: "Do three heads from Block.watch mean three pushes?",
    paths: [
      {
        label: "Three heads",
        summary:
          "Collect three blocks. The first comes from a read and only the next two count as pushes.",
        exchange: {
          moves: [
            [0, "send", "Subscribe →", "newHeads"],
            [1.45, "receive", "← Listening", "ID 0x7"],
            [3, "local", "Opened", "Base"],
            [4.5, "local", "Count opens", "+1"],
            [6, "send", "Head? →", "latest"],
            [7.5, "receive", "← Head", "#104"],
            [9, "push", "← Push 1", "#105"],
            [10.5, "push", "← Push 2", "#106"],
            [12, "local", "Stream.take", "3 heads"],
            [13.5, "decode", "Total pushes", "2"],
          ],
          slots: [
            ["Openings", [0, "0"], [3.5, "1"]],
            ["Heads", [0, "0"], [8.85, "1"], [10.35, "2"], [11.85, "3"]],
            ["Pushes", [0, "0"], [10.35, "1"], [11.85, "2"]],
          ],
        },
        names: ["Listen", "Count", "Read", "Push", "Total"],
        steps: [
          ["Node", "Accept the `newHeads` subscription on the Base socket.", "Accept newHeads"],
          ["Transport", "Increment `subscriptions` once for this opening.", "subscriptions: 1"],
          [
            "Program",
            "Read the latest block for the first head without incrementing `pushed`.",
            "Initial head read",
          ],
          ["Node", "Push the next two consecutive headers.", "Push two headers"],
          [
            "Transport",
            "Count two `pushed` items as `Stream.take(3)` collects its three heads.",
            "pushed: 2",
          ],
        ],
      },
      {
        label: "Reconnect",
        summary: "Count the replacement subscription separately from the messages it delivers.",
        exchange: {
          moves: [
            [0, "local", "Socket open", "ID 0x7"],
            [1.4, "skip", "Socket lost", "ID 0x7"],
            [3, "send", "Subscribe →", "newHeads"],
            [4.5, "receive", "← Listening", "ID 0x8"],
            [6, "local", "Reconnected", "ID 0x8"],
            [9, "local", "Listening", "No pushes"],
          ],
          slots: [
            ["Socket", [0, "Open"], [1.4, "Lost"], [5.85, "Open"]],
            ["Openings", [0, "1"], [6.15, "2"]],
            ["Pushes", [0, "0"]],
          ],
        },
        names: ["Drop", "Reopen", "Count", "Pushes"],
        steps: [
          ["Transport", "Lose the socket after one accepted subscription.", "Socket lost"],
          ["Node", "Accept `eth_subscribe` again on the replacement connection.", "Resubscribe"],
          [
            "Transport",
            "Count a second opening in the same `subscriptions` series.",
            "subscriptions: 2",
          ],
          ["Transport", "Leave `pushed` unchanged until another item arrives.", "No new pushes"],
        ],
      },
    ],
  },
  "reference/transport/retries": {
    question: "Which requests are sent again, and when does it stop?",
    paths: [
      {
        label: "A read",
        summary: "Ask a node that is over its rate for a balance, until it answers.",
        demo: {
          api: "Transport.Retries",
          moves: [
            ["Node", "eth_call", "Reply", "429", true],
            ["wait", "250 ms", "Tries left", "2"],
            ["Node", "eth_call", "Reply", "429", true],
            ["wait", "500 ms", "Tries left", "1"],
            ["Node", "eth_call", "Reply", "0x2a"],
            ["decode", "0x2a", "Balance", "42n"],
          ],
        },
        names: ["Refused", "Wait", "Refused", "Wait", "Reply", "Balance"],
        steps: [
          ["Node", "Refuse `eth_call` with HTTP 429. It did not run it.", "RateLimited"],
          ["Transport", "Wait about 250 ms.", "250 ms"],
          ["Node", "Refuse the same `eth_call` a second time.", "RateLimited"],
          ["Transport", "Wait twice as long, about 500 ms.", "500 ms"],
          ["Node", "Answer the third request.", "eth_call"],
          ["Program", "Receive the balance. It saw no failure.", "42n"],
        ],
      },
      {
        label: "A transaction",
        summary: "Lose the connection while a transaction is sent, and stop there.",
        demo: {
          api: "Eth.sendRawTransaction",
          moves: [
            ["Node", "0x02…ab", "Reply", "Lost", true],
            ["store", "ConnectionLost", "Tries left", "0", true],
          ],
        },
        names: ["Send", "Stop"],
        steps: [
          [
            "Node",
            "The connection drops before the answer. The transaction may have arrived.",
            "ConnectionLost",
          ],
          [
            "Program",
            "Receive the failure at once. Whether to send again is for the program to say.",
            "Not sent again",
          ],
        ],
      },
      {
        label: "The server says when",
        summary: "Wait as long as the header `Retry-After` asks for.",
        demo: {
          api: "Transport.Retries",
          moves: [
            ["Node", "eth_call", "Reply", "429 · 3 s", true],
            ["wait", "3 s", "Tries left", "2"],
            ["Node", "eth_call", "Reply", "0x2a"],
          ],
        },
        names: ["Refused", "Wait", "Reply"],
        steps: [
          ["Node", "Refuse with HTTP 429 and `Retry-After: 3`.", "Retry-After: 3"],
          [
            "Transport",
            "Wait 3 seconds, and not 250 ms. More than 10 seconds would fail at once.",
            "3 seconds",
          ],
          ["Node", "Answer the same request.", "eth_call"],
        ],
      },
    ],
  },
  "reference/transport/wrap": {
    question: "When does a request wrapper call the next transport?",
    paths: [
      {
        label: "Forward and log",
        summary:
          "Forward the first read and the chain check it takes with it, and log their methods.",
        demo: {
          api: "Transport.wrap → logged",
          moves: [
            ["pack", ["Base", "logged"], "Logs", "0"],
            ["Base", "eth_chainId", "Chain", "0x2105"],
            ["store", "eth_chainId", "Logs", "1"],
            ["Base", "blockNumber", "Height", "0x69"],
            ["store", "blockNumber", "Logs", "2"],
          ],
        },
        names: ["Wrap", "Forward", "Log", "Read", "Record"],
        steps: [
          [
            "Program",
            "Wrap the Base HTTP transport with `logged` before building the layer.",
            "Wrap Base HTTP",
          ],
          [
            "Transport",
            "Pass `eth_chainId`, asked with the first request, through `next(request)`.",
            "next(request)",
          ],
          [
            "Program",
            "Log `Base base.example eth_chainId` after the node answers.",
            "Log eth_chainId",
          ],
          [
            "Transport",
            "Forward the program’s `eth_blockNumber` through the same wrap.",
            "eth_blockNumber",
          ],
          [
            "Program",
            "Log the second success and return the height unchanged.",
            "Log eth_blockNumber",
          ],
        ],
      },
      {
        label: "Cached chain ID",
        summary: "Store the first chain ID and answer the next lookup locally.",
        demo: {
          api: "Transport.wrap → cachedChainId",
          moves: [
            ["store", "Ref", "Cache", "Empty"],
            ["Base", "eth_chainId", "RPC", "0x2105"],
            ["store", "0x2105", "Cache", "0x2105"],
            ["decode", "cache hit", "Requests", "1 total"],
          ],
        },
        names: ["Setup", "Miss", "Store", "Reuse"],
        steps: [
          [
            "Program",
            "Use `init` in `cachedChainId` to create a `Ref` per transport.",
            "Initialise Ref",
          ],
          [
            "Transport",
            "Call `next` for the first `eth_chainId` because the cache is empty.",
            "Cache miss",
          ],
          ["Program", "Store the raw reply in the wrap’s `model`.", "Store chain ID"],
          [
            "Transport",
            "Answer the next `eth_chainId` from memory without calling `next`.",
            "Cached eth_chainId",
          ],
        ],
      },
    ],
  },
  "reference/transport/wrap-subscriptions": {
    family: "exchange",
    question: "What does one subscription wrapper see across connections?",
    paths: [
      {
        label: "First opening",
        summary: "Log the subscription ID and close the stream after one head.",
        exchange: {
          moves: [
            [0, "local", "Block.watch", "Start"],
            [1.5, "local", "WebSocket", "Wrap stream"],
            [3, "local", "next(params)", "newHeads"],
            [4.35, "send", "Subscribe →", "newHeads"],
            [6, "receive", "← Listening", "ID 0x7"],
            [9, "local", "Log ID", "0x7"],
            [10, "send", "Head? →", "latest"],
            [11, "receive", "← Head", "#104"],
            [12.25, "send", "Unsubscribe →", "ID 0x7"],
            [13.7, "receive", "← Closed", "true"],
          ],
          slots: [
            ["Wraps", [0, "1"]],
            ["Logged ID", [9, "0x7"]],
            ["Head", [12, "#104"]],
          ],
        },
        names: ["Watch", "Forward", "ID", "Log", "Close"],
        steps: [
          [
            "Program",
            "Start `Block.watch` through the `watched` WebSocket transport.",
            "Block.watch",
          ],
          [
            "Transport",
            "Call `subscribe` once and open `newHeads` with `next(params)`.",
            "next(params)",
          ],
          ["Node", "Accept `eth_subscribe` and return a subscription ID.", "Subscription ID"],
          [
            "Program",
            "Log `opened.id` and pass the `Transport.Opened` stream entry through.",
            "Log opened.id",
          ],
          [
            "Transport",
            "Send `eth_unsubscribe` when `Stream.runHead` stops the only watcher.",
            "eth_unsubscribe",
          ],
        ],
      },
      {
        label: "Reconnect",
        summary: "Keep the wrapper running and log a new ID when the socket reopens.",
        exchange: {
          moves: [
            [0, "local", "Listening", "ID 0x7"],
            [1.5, "skip", "Lost socket", "Reconnect"],
            [3, "send", "Subscribe →", "newHeads"],
            [4.5, "receive", "← Listening", "ID 0x8"],
            [6, "local", "Opened", "0x8 + items"],
            [9, "local", "Log new ID", "0x8"],
          ],
          slots: [
            ["Wraps", [0, "1"]],
            ["First ID", [0, "0x7"]],
            ["Next ID", [9, "0x8"]],
          ],
        },
        names: ["Drop", "Reopen", "Handle", "Log"],
        steps: [
          [
            "Transport",
            "Keep the subscription stream running when the socket disconnects.",
            "Socket lost",
          ],
          ["Node", "Accept `eth_subscribe` on the replacement socket.", "eth_subscribe"],
          [
            "Transport",
            "Emit another `Transport.Opened` with its own `id` and `items`.",
            "New Transport.Opened",
          ],
          [
            "Program",
            "Log the new opening without calling the wrap’s `subscribe` again.",
            "Log new ID",
          ],
        ],
      },
      {
        label: "Count logs",
        summary: "Count each incoming log before it reaches the event decoder.",
        exchange: {
          moves: [
            [0, "local", "Wrap items", "logs"],
            [3, "push", "← Transfer", "Raw log"],
            [6, "local", "Count push", "+1"],
            [7.45, "decode", "Ev.decode", "Transfer"],
          ],
          slots: [
            ["Feed", [0, "logs"]],
            ["Pushes", [0, "0"], [6.3, "1"]],
            ["Decoded", [8.45, "Transfer"]],
          ],
        },
        names: ["Wrap", "Push", "Count"],
        steps: [
          [
            "Program",
            "Wrap `opened.items` for subscriptions whose first parameter is `logs`.",
            "Wrap opened.items",
          ],
          ["Node", "Push a matching log over the socket.", "Push raw log"],
          [
            "Program",
            "Increment `app_logs_pushed` before the event decoder sees the raw log.",
            "app_logs_pushed",
          ],
        ],
      },
    ],
  },
  "reference/testing/test-safe": {
    question: "What happens on the node when owners sign in a test?",
    paths: [
      {
        label: "Two owners",
        summary: "Submit from the app, sign as the second owner, and execute.",
        demo: {
          api: "TestSafe.make({ threshold: 2 })",
          moves: [
            ["Wallet", "sendTransactions", "Status", "1 of 2"],
            ["sign", ["safeTxHash", "bob"], "Status", "2 of 2"],
            ["Anvil", "execute(calls)", "Tx", "0x3c…07"],
            ["test", ["receipt.from", "bob"], "From", "bob ✓"],
          ],
        },
        names: ["Submit", "Confirm", "Execute", "Check"],
        steps: [
          [
            "Wallet",
            "The app submits, and alice signs: the page is in alice's browser.",
            "sendTransactions",
          ],
          ["Program", "The test signs for bob with `page.confirm`.", "page.confirm"],
          ["Node", "Bob sends one transaction, and the Safe runs every call.", "page.execute"],
          ["Program", "`Tx.wait` gives the app the receipt of that transaction.", "Tx.wait"],
        ],
      },
      {
        label: "Refused",
        summary: "Close the window, and check what the app says.",
        demo: {
          api: "page.refuseNext",
          moves: [
            ["store", "refuse", "Next prompt", "Refused"],
            ["Wallet", "sendTransactions", "Answer", "Rejected", true],
            ["test", ["page.waiting", "0"], "Waiting", "0"],
          ],
        },
        names: ["Refuse", "Submit", "Check"],
        steps: [
          ["Program", "Have the user close the next prompt.", "page.refuseNext"],
          [
            "Wallet",
            "Answer as Safe{Wallet} does. The app has `SignerRejected`.",
            "sendTransactions",
          ],
          ["Program", "Check that nothing waits for the owners.", "page.waiting"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
