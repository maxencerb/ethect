import type { Trace } from "./trace.ts";

export const signing = {
  "reference/signing": {
    question: "What does the sign-in example ask of the signer?",
    paths: [
      {
        label: "Wallet",
        names: ["Account", "Compose", "Refresh", "Sign", "Return"],
        steps: [
          [
            "Wallet",
            "Return the accounts for `Signer.address` through `eth_accounts`.",
            "eth_accounts",
          ],
          ["Program", "Put the first address, `me`, in the sign-in message.", "Compose sign-in"],
          [
            "Wallet",
            "Answer `eth_accounts` again: `signMessage` has no `from`.",
            "Refresh accounts",
          ],
          [
            "Wallet",
            "Sign the message with the current first account via `personal_sign`.",
            "personal_sign",
          ],
          [
            "Program",
            "Return `{ me, signature }` without sending a transaction.",
            "{me, signature}",
          ],
        ],
      },
      {
        label: "Local key",
        names: ["Derive", "Hash", "Sign", "Return"],
        steps: [
          ["Signer", "Give `Signer.address` the address derived from the key.", "Derive address"],
          [
            "Program",
            "Hash the sign-in message containing that address under EIP-191.",
            "EIP-191 digest",
          ],
          ["Signer", "Sign the digest locally with the same key.", "Sign locally"],
          [
            "Program",
            "Return `{ me, signature }` without asking a wallet or a node.",
            "{me, signature}",
          ],
        ],
      },
    ],
  },
  "reference/signing/connected": {
    question: "Which wallet signs the login message?",
    paths: [
      {
        label: "Connected",
        names: ["Account", "Session", "Sign", "Return"],
        steps: [
          [
            "Program",
            "Read the active account from `Connection`, without `eth_accounts`.",
            "Active account",
          ],
          [
            "Signer",
            "Find the current session and build its signer on first use.",
            "Session signer",
          ],
          ["Wallet", "Sign `Sign in to Example` with `personal_sign`.", "personal_sign"],
          [
            "Program",
            "Return the signature without asking for wallet capabilities.",
            "Login signature",
          ],
        ],
      },
      {
        label: "Reconnecting",
        names: ["Stored", "Wait", "Confirm", "Request", "Sign"],
        steps: [
          ["Program", "Take the first stored account as the sender.", "Stored account"],
          ["Signer", "Wait for the running `Connection.reconnect` to finish.", "Await reconnect"],
          ["Wallet", "Confirm the same account and chain without a prompt.", "Confirm session"],
          ["Signer", "Ask the confirmed wallet to sign for that account.", "Request signature"],
          ["Wallet", "Return the signature through `personal_sign`.", "personal_sign"],
        ],
      },
      {
        label: "Stored only",
        names: ["Stored", "Session", "Close"],
        steps: [
          [
            "Program",
            "Read the remembered account from a `reconnecting` state.",
            "Remembered address",
          ],
          ["Signer", "Find no live session and no `reconnect` in progress.", "No session"],
          [
            "Program",
            "Fail with `SignerError` reason `Disconnected` without a prompt.",
            "Disconnected",
          ],
        ],
      },
    ],
  },
  "reference/signing/from-sign": {
    question: "What does the KMS see when it signs an order?",
    paths: [
      {
        label: "Matching key",
        names: ["Digest", "Sign", "Parity", "Return"],
        steps: [
          ["Program", "Hash `order` locally under EIP-712.", "Hash order"],
          [
            "Service",
            "Sign only the 32-byte digest with `keyId` and return `r` and `s`.",
            "KMS: r‖s",
          ],
          [
            "Signer",
            "Find the parity that recovers the configured desk address.",
            "Recover parity",
          ],
          ["Program", "Return the 65-byte signature without asking a node.", "65-byte signature"],
        ],
      },
      {
        label: "Wrong key",
        names: ["Sign", "Key", "Parity", "Reject"],
        steps: [
          ["Program", "Pass the order digest to `sign` once.", "sign(digest)"],
          ["Service", "Return `r` and `s` from a different key.", "Wrong key"],
          ["Signer", "Try both parities against the desk address.", "Test both parities"],
          [
            "Program",
            "Fail with `InvalidKey` because neither recovers that address.",
            "InvalidKey",
          ],
        ],
      },
    ],
  },
  "reference/signing/make": {
    question: "What does the device get to sign, and what gets checked?",
    paths: [
      {
        label: "Message",
        names: ["Digest", "Bytes", "Approve", "Verify"],
        steps: [
          ["Program", "Compute the EIP-191 digest for the signature check.", "EIP-191 digest"],
          [
            "Signer",
            "Pass the original bytes to `account.signMessage`, without the prefix.",
            "Unprefixed bytes",
          ],
          [
            "Service",
            "Show the message on the device and return its signature on approval.",
            "Approve message",
          ],
          [
            "Program",
            "Check that the signature recovers `account.address` from the digest.",
            "Check address",
          ],
        ],
      },
      {
        label: "Typed data",
        names: ["Digest", "Fields", "Approve", "Verify"],
        steps: [
          ["Program", "Check the fields and compute the EIP-712 digest.", "EIP-712 digest"],
          [
            "Signer",
            "Pass the full data, not the digest, to `account.signTypedData`.",
            "Full typed data",
          ],
          [
            "Service",
            "Show the fields on the device and return its signature on approval.",
            "Approve fields",
          ],
          [
            "Program",
            "Return the signature only if it recovers `account.address`.",
            "Verified signature",
          ],
        ],
      },
    ],
  },
  "reference/signing/private-key": {
    question: "How does one key sign both values without a node?",
    paths: [
      {
        label: "Valid key",
        names: ["Address", "Message", "Digest", "Permit", "Return"],
        steps: [
          [
            "Program",
            "Derive the account from the redacted key when the layer is built.",
            "Derive address",
          ],
          [
            "Signer",
            "Sign the EIP-191 digest of `hello` and wipe the temporary key bytes.",
            "Sign hello",
          ],
          ["Signer", "Hash `permit` under EIP-712 without looking up its chain.", "Hash permit"],
          ["Signer", "Sign that digest with the same key and wipe the bytes again.", "Sign permit"],
          ["Program", "Return the two signatures as `{ message, typed }`.", "Two signatures"],
        ],
      },
      {
        label: "Invalid key",
        names: ["Secret", "Check", "Reject"],
        steps: [
          ["Program", "Read `PRIVATE_KEY` as a `Redacted` value.", "Redacted key"],
          [
            "Signer",
            "Check the length and range of the key while building the layer.",
            "Validate key",
          ],
          [
            "Program",
            "Fail with `InvalidKey` before signing, without quoting the secret.",
            "InvalidKey",
          ],
        ],
      },
    ],
  },
  "reference/signing/wallet": {
    question: "When does the wallet need to change chains to sign?",
    paths: [
      {
        label: "Message",
        names: ["Encode", "Sign", "Return"],
        steps: [
          ["Program", "Encode the sign-in text as UTF-8 bytes.", "UTF-8 bytes"],
          [
            "Signer",
            "Send `personal_sign` with the bytes first and the account second.",
            "personal_sign",
          ],
          [
            "Wallet",
            "Return the approved signature without an `eth_chainId` check.",
            "Message signature",
          ],
        ],
      },
      {
        label: "Switch",
        names: ["Encode", "Mismatch", "Switch", "Verify", "Sign"],
        steps: [
          ["Program", "Validate the typed data and encode it as JSON.", "Typed data JSON"],
          [
            "Wallet",
            "Report a different chain from `domain.chainId` via `eth_chainId`.",
            "Chain mismatch",
          ],
          [
            "Signer",
            "Request `wallet_switchEthereumChain` for the domain’s chain.",
            "Switch chain",
          ],
          ["Wallet", "Confirm the requested chain on a second `eth_chainId`.", "Recheck chain"],
          ["Wallet", "Sign the JSON with `eth_signTypedData_v4`.", "eth_signTypedData_v4"],
        ],
      },
      {
        label: "Fail",
        names: ["Check", "Chain", "Reject"],
        steps: [
          [
            "Program",
            "Validate the typed data with `onWrongChain` set to `fail`.",
            "Strict chain check",
          ],
          [
            "Wallet",
            "Report a different chain from `domain.chainId` via `eth_chainId`.",
            "Wrong chain",
          ],
          [
            "Signer",
            "Fail with `ChainMismatch` without asking to switch or sign.",
            "ChainMismatch",
          ],
        ],
      },
    ],
  },
  "reference/signer": {
    question: "Who submits a single transfer and what comes back?",
    paths: [
      {
        label: "Local key",
        names: ["Encode", "Prepare", "Sign", "Submit", "Pending"],
        steps: [
          [
            "Program",
            "Give `Signer.Sender` the encoded transfer and its chain.",
            "Encoded transfer",
          ],
          ["Node", "Supply fee and gas estimates and the first pending nonce.", "Fees, gas, nonce"],
          ["Signer", "Sign locally and pass the signed bytes to `Tx.Broadcast`.", "Sign locally"],
          [
            "Node",
            "Accept `eth_sendRawTransaction` and return the transaction hash.",
            "eth_sendRawTransaction",
          ],
          ["Program", "Return a `Tx.Pending` with the hash, not a receipt.", "Tx.Pending"],
        ],
      },
      {
        label: "KMS",
        names: ["Digest", "Sign", "Verify", "Hash"],
        steps: [
          [
            "Signer",
            "Prepare the transfer and hash the unsigned transaction locally.",
            "Unsigned digest",
          ],
          [
            "Service",
            "Sign the digest through the callback supplied to `Signer.fromSign`.",
            "sign(digest)",
          ],
          [
            "Signer",
            "Check the signature against the sender and encode the transaction.",
            "Verify and encode",
          ],
          ["Node", "Accept the signed bytes and return a transaction hash.", "Transaction hash"],
        ],
      },
      {
        label: "Wallet",
        names: ["Call", "Chain", "Submit", "Pending"],
        steps: [
          ["Program", "Give `Signer.Sender` one call with no requested capability.", "Single call"],
          ["Wallet", "Confirm the requested chain through `eth_chainId`.", "eth_chainId"],
          [
            "Wallet",
            "Approve, sign and send the transfer through `eth_sendTransaction`.",
            "eth_sendTransaction",
          ],
          ["Program", "Return a `Tx.Pending` with the wallet’s transaction hash.", "Tx.Pending"],
        ],
      },
    ],
  },
  "reference/signer/accounts": {
    question: "Where do the active address and its capabilities come from?",
    paths: [
      {
        label: "Local key",
        names: ["Address", "Chain", "Flags"],
        steps: [
          ["Signer", "List the single address derived from the key.", "Key address"],
          [
            "Program",
            "Use that address for `Signer.capabilities({ chainId: 8453 })`.",
            "chainId: 8453",
          ],
          [
            "Signer",
            'Return `atomic: "unsupported"` and `unattended: true` locally.',
            "unattended: true",
          ],
        ],
      },
      {
        label: "Wallet",
        names: ["Request", "Select", "Chain", "Check", "Cache"],
        steps: [
          [
            "Wallet",
            "List the accounts visible to the app through `eth_accounts`.",
            "eth_accounts",
          ],
          [
            "Signer",
            "Take the first account for `capabilities()` when `from` is absent.",
            "First account",
          ],
          [
            "Transport",
            "Supply the chain ID, asking the node only if it is not known.",
            "Transport.chainId",
          ],
          [
            "Wallet",
            "Answer `wallet_getCapabilities` for this account and chain on first use.",
            "wallet_getCapabilities",
          ],
          [
            "Signer",
            "On a provider with events, keep the answer until `accountsChanged`.",
            "Cache capabilities",
          ],
        ],
      },
      {
        label: "No accounts",
        names: ["Request", "Empty", "Reject"],
        steps: [
          ["Program", "Ask for the first account with `Signer.address`.", "Signer.address"],
          ["Wallet", "Return `[]` from `eth_accounts` without prompting.", "eth_accounts → []"],
          ["Signer", "Fail with `Unauthorized` because there is no first account.", "Unauthorized"],
        ],
      },
    ],
  },
  "reference/signer/all": {
    question: "Which member of the team signs the message?",
    paths: [
      {
        label: "No sender",
        names: ["Accounts", "Default", "Select", "Sign"],
        steps: [
          [
            "Signer",
            "List accounts in signer order, keeping the first copy of each address.",
            "Unique accounts",
          ],
          ["Program", "With no `from`, select `hot`, the first account.", "Default: hot"],
          ["Signer", "Find `hot` on the first signer and stop the search.", "First signer"],
          [
            "Signer",
            "Sign `from the hot key` locally without calling the KMS.",
            "Hot key signature",
          ],
        ],
      },
      {
        label: "Treasury",
        names: ["From", "Skip", "Select", "Sign", "Verify"],
        steps: [
          ["Program", "Set `from` to `treasury` for the second message.", "from: treasury"],
          ["Signer", "Check the local key’s accounts first: it holds only `hot`.", "Skip hot key"],
          [
            "Signer",
            "Find `treasury` on the second signer and pass it the message.",
            "Treasury signer",
          ],
          ["Service", "Sign the EIP-191 digest through `kmsSign`.", "kmsSign(digest)"],
          ["Signer", "Check the signature against `treasury` and return it.", "Check treasury"],
        ],
      },
      {
        label: "Unknown sender",
        names: ["From", "Search", "Reject"],
        steps: [
          ["Program", "Name a `from` address outside the team.", "Unknown sender"],
          ["Signer", "Read both account lists successfully and find no match.", "No account match"],
          [
            "Program",
            "Fail with `Unauthorized` without asking either key to sign.",
            "Unauthorized",
          ],
        ],
      },
    ],
  },
  "reference/signer/connected": {
    question: "How does the payment reach the currently connected wallet?",
    paths: [
      {
        label: "Connected",
        names: ["Account", "Session", "Chain", "Submit", "Pending"],
        steps: [
          [
            "Program",
            "Pair the connection’s active account with the transport’s `chainId`.",
            "Account + chain",
          ],
          [
            "Signer",
            "Use the current session’s provider, building its sender on first use.",
            "Session sender",
          ],
          ["Wallet", "Confirm mainnet with `eth_chainId`.", "Mainnet: 1"],
          [
            "Wallet",
            "Send the payment with `eth_sendTransaction` after approval.",
            "eth_sendTransaction",
          ],
          ["Program", "Receive the pending transaction hash from `sender.submit`.", "Pending hash"],
        ],
      },
      {
        label: "Wallet replaced",
        names: ["Switch", "Cleanup", "Account", "Sender"],
        steps: [
          ["Program", "Connect another wallet and close the previous session.", "Replace wallet"],
          ["Signer", "Remove the old signer’s listeners with that session.", "Remove listeners"],
          ["Program", "Read the new active account for the next payment.", "New account"],
          [
            "Signer",
            "Build a sender for the new provider and route the payment to it.",
            "New sender",
          ],
        ],
      },
      {
        label: "Reconnect fails",
        names: ["Stored", "Wait", "Empty", "Close"],
        steps: [
          [
            "Program",
            "Use the remembered account while `Connection.reconnect` runs.",
            "Stored account",
          ],
          [
            "Signer",
            "Wait for that reconnection before submitting the payment.",
            "Await reconnect",
          ],
          [
            "Wallet",
            "Return no accounts, leaving the connection `disconnected`.",
            "eth_accounts → []",
          ],
          ["Signer", "Fail with `Disconnected` before asking any wallet to send.", "Disconnected"],
        ],
      },
    ],
  },
  "reference/signer/from-sign": {
    question: "Which bytes go to the KMS and which go to the node?",
    paths: [
      {
        label: "Message",
        names: ["Digest", "Sign", "Parity", "Return"],
        steps: [
          ["Program", "Hash `hello` with its EIP-191 prefix and byte length.", "Hash hello"],
          ["Service", "Sign the 32-byte digest once and return `r` and `s`.", "KMS: r‖s"],
          ["Signer", "Find the parity that recovers the treasury address.", "Recover parity"],
          ["Program", "Return the signature without contacting a node.", "Message signature"],
        ],
      },
      {
        label: "Submit",
        names: ["Prepare", "Digest", "Sign", "Encode", "Submit"],
        steps: [
          [
            "Signer",
            "Fill in fees, gas and nonce through the caller’s transport.",
            "Fees, gas, nonce",
          ],
          ["Program", "Hash the encoded transaction without a signature.", "Unsigned digest"],
          ["Service", "Sign only the digest with the treasury key.", "Sign digest"],
          [
            "Signer",
            "Check the recovered address and encode the signed transaction.",
            "Encode transaction",
          ],
          [
            "Node",
            "Accept the signed bytes via `eth_sendRawTransaction` and return a hash.",
            "eth_sendRawTransaction",
          ],
        ],
      },
    ],
  },
  "reference/signer/make": {
    question: "Who turns a device signature into a transaction?",
    paths: [
      {
        label: "Submit",
        names: ["Prepare", "Sign", "Verify", "Submit", "Hash"],
        steps: [
          [
            "Signer",
            "Prepare `Signer.Unsigned` with the call, chain, fees, gas and nonce.",
            "Signer.Unsigned",
          ],
          [
            "Service",
            "Sign the whole transaction on the device and return only a signature.",
            "Device signature",
          ],
          [
            "Signer",
            "Check the signature against the digest and `account.address`.",
            "Check address",
          ],
          [
            "Signer",
            "Encode the signed transaction and send it through `Tx.Broadcast`.",
            "Tx.Broadcast",
          ],
          ["Node", "Return the transaction hash on acceptance.", "Transaction hash"],
        ],
      },
      {
        label: "Device refuses",
        names: ["Request", "Refuse", "Release", "Reject"],
        steps: [
          [
            "Signer",
            "Take the next nonce and pass the transaction to `account.signTransaction`.",
            "signTransaction",
          ],
          ["Service", "Report `refused` when the user declines on the device.", "Device refused"],
          ["Signer", "Release the nonce without broadcasting anything.", "Release nonce"],
          ["Program", "Receive the account’s `SignerRejected` failure.", "SignerRejected"],
        ],
      },
    ],
  },
  "reference/signer/nonces": {
    question: "How does the signer choose the next nonce?",
    paths: [
      {
        label: "Serial",
        names: ["Counter", "Pending", "Send", "Hash", "Advance"],
        steps: [
          ["Signer", "Find the counter for this transport, chain and account.", "Nonce counter"],
          [
            "Node",
            'On first use, answer `eth_getTransactionCount(account, "pending")`.',
            "eth_getTransactionCount",
          ],
          ["Signer", "Run `send(nonce)` while the next send waits.", "send(nonce)"],
          ["Node", "Accept the transaction and return its hash.", "Accepted hash"],
          ["Signer", "Use the next number without asking for the count again.", "Next nonce"],
        ],
      },
      {
        label: "Lost reply",
        names: ["Bytes", "Resend", "Conflict", "Lookup", "Hash"],
        steps: [
          [
            "Signer",
            "Keep the signed bytes and their hash when the node does not answer.",
            "Keep signed bytes",
          ],
          ["Signer", "Resend the same bytes after 200 ms without signing again.", "Resend: 200 ms"],
          ["Node", "Report that the nonce is too low.", "Nonce too low"],
          [
            "Node",
            "Find this transaction by hash with `eth_getTransactionByHash`.",
            "eth_getTransactionByHash",
          ],
          ["Signer", "Treat the send as successful and return the original hash.", "Original hash"],
        ],
      },
      {
        label: "Nonce used elsewhere",
        names: ["Conflict", "Miss", "Refresh", "Retry"],
        steps: [
          ["Node", "Refuse the transaction because its nonce is too low.", "Nonce too low"],
          ["Node", "Return `null` for `eth_getTransactionByHash` with our hash.", "Hash not found"],
          ["Signer", "Read the pending count again and skip the used nonces.", "Refresh count"],
          ["Signer", "Sign at the new nonce and try the send once more.", "Retry once"],
        ],
      },
      {
        label: "Pipelined gap",
        names: ["Limit", "Skip", "Gap", "Fill", "Result"],
        steps: [
          ["Signer", "Allow up to 16 sends at once with `inFlight: 16`.", "inFlight: 16"],
          ["Node", "Refuse one transaction but accept a later nonce.", "Skipped nonce"],
          ["Signer", "Find the gap still open after all sends finish.", "Open gap"],
          [
            "Signer",
            'With `gap: "fill"`, send an empty transaction to self at that nonce.',
            "Self-transfer",
          ],
          ["Node", "Accept the empty transfer so later transactions can be mined.", "Gap filled"],
        ],
      },
    ],
  },
  "reference/signer/private-key": {
    question: "What leaves the program when a local key sends?",
    paths: [
      {
        label: "Transfer",
        names: ["Amount", "Prepare", "Submit", "Pending", "Receipt"],
        steps: [
          ["Program", "Prepare the transfer of `10n ** 15n` wei to `TO` on mainnet.", "10¹⁵ wei"],
          [
            "Node",
            "Supply fee data and estimate gas, then give the first pending nonce.",
            "Fees, gas, nonce",
          ],
          [
            "Signer",
            "Sign locally and send only the signed bytes through `Tx.Broadcast`.",
            "Tx.Broadcast",
          ],
          ["Node", "Return a hash on acceptance, not proof of inclusion.", "Pending hash"],
          [
            "Program",
            "Wait for inclusion and return the receipt from `Tx.send`.",
            "Hash → receipt",
          ],
        ],
      },
      {
        label: "Several calls",
        names: ["Simulate", "Gas", "Submit", "Hashes", "Return"],
        steps: [
          [
            "Node",
            "Supply one fee estimate and simulate the sequence with `eth_simulateV1`.",
            "eth_simulateV1",
          ],
          ["Signer", "Set each gas limit to the simulated gas used plus 50%.", "Gas + 50%"],
          ["Signer", "Sign and broadcast one transaction per call in order.", "Broadcast in order"],
          ["Node", "Return a separate hash for each accepted transaction.", "Transaction hashes"],
          [
            "Program",
            "Receive the hashes and nonces from `submit`, not an atomic batch.",
            "Hashes + nonces",
          ],
        ],
      },
      {
        label: "Estimate reverts",
        names: ["Prepare", "Estimate", "Revert"],
        steps: [
          ["Program", "Leave the gas limit unset for a contract call.", "Gas unset"],
          ["Node", "Report a revert during `eth_estimateGas`.", "eth_estimateGas reverts"],
          [
            "Signer",
            "Fail `submit` with `Signer.Estimate.Reverted` before signing.",
            "EstimateReverted",
          ],
        ],
      },
    ],
  },
  "reference/signer/sign-message": {
    question: "What exactly does the account sign?",
    paths: [
      {
        label: "Text",
        names: ["Encode", "Digest", "Sign", "Return"],
        steps: [
          ["Program", "Encode `I agree to the terms` as 20 UTF-8 bytes.", "20 UTF-8 bytes"],
          [
            "Program",
            "Hash the EIP-191 prefix, the decimal length `20` and those bytes.",
            "EIP-191 digest",
          ],
          ["Signer", "Sign the digest locally with the first account’s key.", "Sign locally"],
          ["Program", "Return 65 bytes of hex with `v` equal to 27 or 28.", "65-byte signature"],
        ],
      },
      {
        label: "Raw bytes",
        names: ["Bytes", "Digest", "Sign"],
        steps: [
          [
            "Program",
            'Read `{ raw: "0x1234" }` as two bytes, not six text characters.',
            "0x12 · 0x34",
          ],
          [
            "Program",
            "Hash the EIP-191 prefix, the length `2` and bytes `0x12` and `0x34`.",
            "EIP-191: 2 bytes",
          ],
          [
            "Signer",
            "Sign that digest and return a different signature from the text form.",
            "Signature: raw",
          ],
        ],
      },
      {
        label: "Wallet",
        names: ["Select", "Sign", "Return"],
        steps: [
          [
            "Program",
            "Choose `treasury` with `from` and encode `approved` as UTF-8.",
            "from: treasury",
          ],
          [
            "Signer",
            "Request `personal_sign` with the message bytes before the account.",
            "personal_sign",
          ],
          [
            "Wallet",
            "Sign under EIP-191 on approval and return the signature.",
            "EIP-191 signature",
          ],
        ],
      },
    ],
  },
  "reference/signer/sign-transaction": {
    question: "How can a transaction have a hash before it is sent?",
    paths: [
      {
        label: "Local key",
        names: ["Encode", "Estimate", "Nonce", "Digest", "Return"],
        steps: [
          ["Program", "Encode the transfer to `TO` for the transport’s chain.", "Encode transfer"],
          ["Node", "Supply fee data and the gas estimate for the transfer.", "Fees + gas"],
          ["Signer", "Look up the next nonce without reserving it.", "Peek nonce"],
          [
            "Signer",
            "Sign the transaction and hash its signed bytes locally.",
            "Hash signed bytes",
          ],
          [
            "Program",
            "Receive `{ raw, hash, nonce, from, chainId }` without a broadcast.",
            "Signer.Signed",
          ],
        ],
      },
      {
        label: "Fields set",
        names: ["Chain", "Gas", "Sign", "Bytes"],
        steps: [
          ["Transport", "Supply the chain ID for the encoded call.", "Transport.chainId"],
          [
            "Signer",
            "Use the supplied nonce, `80_000n` gas and both fee fields as given.",
            "Gas: 80_000n",
          ],
          [
            "Signer",
            "Sign and hash the bytes without estimating or advancing the counter.",
            "Sign and hash",
          ],
          ["Program", "Keep `raw` for a later send.", "Keep raw bytes"],
        ],
      },
      {
        label: "Wallet",
        names: ["Chain", "Sign", "Check", "Hash"],
        steps: [
          ["Wallet", "Confirm the transport’s chain with `eth_chainId`.", "eth_chainId"],
          ["Wallet", "Return signed bytes through `eth_signTransaction`.", "eth_signTransaction"],
          [
            "Program",
            "Read the nonce and check the chain ID if the bytes include one.",
            "Nonce + chain",
          ],
          ["Program", "Hash the returned bytes without sending them to a node.", "Hash raw bytes"],
        ],
      },
      {
        label: "Unsupported wallet",
        names: ["Chain", "Refusal", "Error"],
        steps: [
          ["Signer", "Check the wallet’s chain before requesting a signature.", "Verify chain"],
          [
            "Wallet",
            "Reject `eth_signTransaction` as unsupported with code `4200`.",
            "Unsupported: 4200",
          ],
          [
            "Program",
            "Fail with `TxUnsupported` reason `signing` without broadcasting.",
            "TxUnsupported",
          ],
        ],
      },
    ],
  },
  "reference/signer/sign-typed-data": {
    question: "How does the permit become an EIP-712 signature?",
    paths: [
      {
        label: "Local key",
        names: ["Permit", "Domain", "Digest", "Sign"],
        steps: [
          [
            "Program",
            "Build `Permit` for `1_000_000n` units with nonce `0n`.",
            "Permit: 1_000_000n",
          ],
          [
            "Program",
            "Derive `EIP712Domain` from the USD Coin domain and check the fields.",
            "EIP712Domain",
          ],
          [
            "Program",
            "Hash `0x1901`, the domain separator and the permit hash together.",
            "EIP-712 digest",
          ],
          [
            "Signer",
            "Sign the digest with the owner’s key and return the signature.",
            "Owner signature",
          ],
        ],
      },
      {
        label: "Wallet",
        names: ["Encode", "Chain", "Request", "Approve"],
        steps: [
          [
            "Program",
            "Check the permit and write its big integers as decimal strings in JSON.",
            "Permit JSON",
          ],
          ["Wallet", "Confirm chain `1`, the chain in the USD Coin domain.", "chainId: 1"],
          [
            "Signer",
            "Pass the owner and the JSON to `eth_signTypedData_v4`.",
            "eth_signTypedData_v4",
          ],
          ["Wallet", "Show the fields and return the signature on approval.", "Approve permit"],
        ],
      },
      {
        label: "Missing field",
        names: ["Input", "Check", "Reject"],
        steps: [
          [
            "Program",
            "Declare `deadline` in `Permit` but omit it from the message.",
            "Omit deadline",
          ],
          [
            "Signer",
            "Find that `Permit.deadline` is missing while computing the digest.",
            "Missing deadline",
          ],
          [
            "Program",
            "Receive `SignerError` reason `Unknown` before any signing prompt.",
            "SignerError: Unknown",
          ],
        ],
      },
    ],
  },
  "reference/signer/wallet": {
    question: "Which requests go to the wallet and which go to your node?",
    paths: [
      {
        label: "Balance",
        names: ["Account", "Describe", "Read", "Return"],
        steps: [
          ["Wallet", "Return the permitted accounts through `eth_accounts`.", "eth_accounts"],
          ["Program", "Use the first address as `me` in `Eth.getBalance`.", "Eth.getBalance(me)"],
          ["Node", "Read the balance at `latest` through the mainnet transport.", "eth_getBalance"],
          ["Program", "Return `{ me, balance }` without a signing prompt.", "{me, balance}"],
        ],
      },
      {
        label: "One payment",
        names: ["Chain", "Send", "Hash", "Receipt"],
        steps: [
          ["Wallet", "Confirm the payment’s chain through `eth_chainId`.", "eth_chainId"],
          [
            "Signer",
            "Send one `eth_sendTransaction` request with the given `21_000n` gas.",
            "eth_sendTransaction",
          ],
          ["Wallet", "Choose fees, sign and send on approval, then return a hash.", "Payment hash"],
          [
            "Node",
            "Supply the receipt for `Tx.send` once the payment is included.",
            "Payment receipt",
          ],
        ],
      },
      {
        label: "Atomic batch",
        names: ["Check", "Submit", "Wait", "Poll", "Receipts"],
        steps: [
          ["Signer", "Confirm atomic support and check the wallet’s chain.", "Atomic support"],
          ["Wallet", "Accept `wallet_sendCalls` and return a batch ID.", "wallet_sendCalls"],
          ["Program", "Pass the `Tx.Handle` from `Tx.submit` to `Tx.wait`.", "Tx.wait(handle)"],
          [
            "Wallet",
            "Report inclusion and hashes through `wallet_getCallsStatus`.",
            "wallet_getCallsStatus",
          ],
          ["Node", "Supply the receipts for those hashes.", "Batch receipts"],
        ],
      },
    ],
  },
  "reference/signature/from-hex": {
    question: "How do the signature bytes become the parts a permit takes?",
    paths: [
      {
        label: "Example signature",
        names: ["Split", "Check", "Parity", "Permit"],
        steps: [
          [
            "Program",
            "Split the 65 bytes into 32 bytes each for `r` and `s`, then one for `v`.",
            "Split r‖s‖v",
          ],
          [
            "Program",
            "Check that both numbers are above zero and below the curve order.",
            "Check scalars",
          ],
          ["Program", "Read the last byte, `0x1b`, as `yParity: 0`.", "yParity: 0"],
          ["Program", "For the permit, compute `v` as `27 + yParity`, here `27`.", "Permit v: 27"],
        ],
      },
      {
        label: "High s",
        names: ["Read", "Check", "Flip", "Encode"],
        steps: [
          ["Program", "Read `r`, `s` and the parity indicated by `v`.", "Read parity"],
          ["Program", "Find `s` in the upper half of the curve order.", "High s"],
          ["Program", "Replace it with `order - s` and flip `yParity`.", "Flip parity"],
          [
            "Program",
            "Write different bytes with `toHex` that recover the same address.",
            "Signature.toHex",
          ],
        ],
      },
      {
        label: "64 bytes",
        names: ["Split", "Check", "Reject"],
        steps: [
          ["Program", "Read two valid numbers, `r` and `s`.", "Read r‖s"],
          ["Program", "Find no final `v` byte to determine the parity.", "Missing v"],
          ["Program", "Fail with `SignatureError` instead of guessing a parity.", "SignatureError"],
        ],
      },
    ],
  },
  "reference/signature/recover": {
    question: "How does a signed digest identify a key without a node?",
    paths: [
      {
        label: "Digest",
        names: ["Decode", "Digest", "Recover", "Address"],
        steps: [
          ["Program", "Read `r`, `s` and `yParity` from the signature.", "Decode signature"],
          [
            "Program",
            "Use the 32 bytes of `0x5c…5c` as the digest without hashing it again.",
            "Digest: 0x5c…5c",
          ],
          [
            "Program",
            "Recover the secp256k1 public key and hash its two coordinates.",
            "Recover public key",
          ],
          ["Program", "Take the last 20 bytes as the address `0xf39f…2266`.", "0xf39f…2266"],
        ],
      },
      {
        label: "Different digest",
        names: ["Digest", "Recover", "Address"],
        steps: [
          ["Program", "Keep the signature but change the 32-byte digest.", "Change digest"],
          ["Program", "Recover the public key for that new digest.", "New public key"],
          [
            "Program",
            "Return a different address, not a verdict on the original signer.",
            "Different address",
          ],
        ],
      },
    ],
  },
  "reference/signature/recover-message": {
    question: "Which bytes must match the signed message?",
    paths: [
      {
        label: "Sign-in text",
        names: ["Encode", "Digest", "Recover", "Address"],
        steps: [
          ["Program", "Encode `Sign in to Example` as 18 UTF-8 bytes.", "18 UTF-8 bytes"],
          [
            "Program",
            "Hash the EIP-191 prefix, the length `18` and those bytes.",
            "EIP-191 digest",
          ],
          [
            "Program",
            "Recover the public key from that digest and the signature.",
            "Recover public key",
          ],
          ["Program", "Derive the address `0xf39f…2266` locally.", "0xf39f…2266"],
        ],
      },
      {
        label: "Raw order hash",
        names: ["Hash", "Bytes", "Digest", "Address"],
        steps: [
          ["Program", "Hash `an order` with `Hash.keccak256Utf8`.", "Hash.keccak256Utf8"],
          [
            "Program",
            "Pass `{ raw }` so the message is 32 bytes, not the hex text.",
            "32 raw bytes",
          ],
          [
            "Program",
            "Include the EIP-191 prefix and length `32` in the message digest.",
            "EIP-191 digest",
          ],
          [
            "Program",
            "Recover the address from that digest and the order signature.",
            "Signer address",
          ],
        ],
      },
    ],
  },
  "reference/signature/recover-typed-data": {
    question: "How does the signed permit lead back to its owner?",
    paths: [
      {
        label: "Original permit",
        names: ["Domain", "Permit", "Digest", "Owner"],
        steps: [
          [
            "Program",
            "Hash the USD Coin domain for chain `1` and its verifying contract.",
            "Domain separator",
          ],
          [
            "Program",
            "Hash the `Permit` fields in declared order, including nonce `0n`.",
            "Hash Permit",
          ],
          [
            "Program",
            "Build the EIP-712 digest from `0x1901` and the two hashes.",
            "EIP-712 digest",
          ],
          [
            "Program",
            "Recover `0xf39f…2266` from the signature, matching `permit.message.owner`.",
            "Owner: 0xf39f…2266",
          ],
        ],
      },
      {
        label: "Changed nonce",
        names: ["Nonce", "Digest", "Address"],
        steps: [
          ["Program", "Change `nonce` to `1n` but keep the original signature.", "nonce: 1n"],
          ["Program", "Compute a different permit hash and EIP-712 digest.", "Changed digest"],
          [
            "Program",
            "Recover another address without checking it against `owner`.",
            "Different address",
          ],
        ],
      },
    ],
  },
  "reference/signature/verify": {
    question: "When does verifying a signed digest need a node?",
    paths: [
      {
        label: "Matching key",
        names: ["Recover", "Compare", "Result"],
        steps: [
          [
            "Program",
            "Use the supplied 32-byte digest and the signature’s parity.",
            "Digest + parity",
          ],
          [
            "Program",
            "Recover the key’s address and compare it with `ADDRESS`.",
            "Compare addresses",
          ],
          ["Program", "Return `true` on a match without asking the node.", "Verified: true"],
        ],
      },
      {
        label: "Contract",
        names: ["Mismatch", "Encode", "Call", "Verify", "Result"],
        steps: [
          ["Program", "Find no local match for the contract’s address.", "No key match"],
          [
            "Program",
            "Append the address, digest and signature to the validator code.",
            "Validator calldata",
          ],
          ["Node", "Run one `eth_call` without `to` at the selected block.", "eth_call"],
          ["Node", "Check `isValidSignature` on the contract under ERC-1271.", "isValidSignature"],
          [
            "Program",
            "Read `0x01` as `true`, and `0x00` or a revert as `false`.",
            "Decode verdict",
          ],
        ],
      },
      {
        label: "Not deployed",
        names: ["Wrapper", "Unwrap", "Simulate", "Verify", "Result"],
        steps: [
          [
            "Program",
            "Pass the unmatched ERC-6492 signature intact to the validator.",
            "ERC-6492 wrapper",
          ],
          [
            "Node",
            "Unwrap the factory, calldata and inner signature inside one `eth_call`.",
            "Unwrap signature",
          ],
          [
            "Node",
            "Run the factory to deploy the wallet only for this call.",
            "Simulate deployment",
          ],
          ["Node", "Ask that wallet to validate the inner signature.", "isValidSignature"],
          [
            "Program",
            "Read the result without leaving a contract on the chain.",
            "Validator verdict",
          ],
        ],
      },
    ],
  },
  "reference/signature/verify-message": {
    question: "Did the claimed account sign this message?",
    paths: [
      {
        label: "Sign-in",
        names: ["Address", "Digest", "Compare", "Result"],
        steps: [
          ["Program", "Validate `claimed` with `Address.make`.", "Address.make(claimed)"],
          ["Program", "Compute the EIP-191 digest of `Sign in to Example`.", "EIP-191 digest"],
          [
            "Program",
            "Recover `0xf39f…2266` and match it to the claimed address.",
            "Address match",
          ],
          ["Program", "Return `true` without an `eth_call`.", "Verified: true"],
        ],
      },
      {
        label: "Multisig",
        names: ["Digest", "Call", "Check", "Result"],
        steps: [
          [
            "Program",
            "Hash `approved` under EIP-191 and find no key matching `TREASURY`.",
            "Hash “approved”",
          ],
          ["Node", "Run the validator in one `eth_call` without `to`.", "Validator eth_call"],
          [
            "Node",
            "Ask the multisig whether it accepts this digest and signature.",
            "Multisig check",
          ],
          [
            "Program",
            "Return `true` if the multisig accepts, even though no key matched.",
            "Verified: true",
          ],
        ],
      },
      {
        label: "No reply",
        names: ["Mismatch", "Request", "Error"],
        steps: [
          ["Program", "Find no local match for the claimed address and message.", "No key match"],
          ["Transport", "Send the validator call but get no answer from the node.", "No RPC reply"],
          [
            "Program",
            "Propagate the transport failure instead of returning `false`.",
            "TransportError",
          ],
        ],
      },
    ],
  },
  "reference/signature/verify-typed-data": {
    question: "Does the signature still cover this version of the permit?",
    paths: [
      {
        label: "Original permit",
        names: ["Digest", "Compare", "Result"],
        steps: [
          [
            "Program",
            "Hash the USD Coin domain and `Permit` with nonce `0n` under EIP-712.",
            "Hash permit",
          ],
          ["Program", "Recover the signing address and compare it with `OWNER`.", "Compare OWNER"],
          [
            "Program",
            "Return `true` locally, without reading the token contract.",
            "Verified: true",
          ],
        ],
      },
      {
        label: "Changed nonce",
        names: ["Nonce", "Mismatch", "Call", "Result"],
        steps: [
          ["Program", "Recompute the permit digest with nonce `1n` instead of `0n`.", "nonce: 1n"],
          [
            "Program",
            "Check the original signature: it no longer recovers `OWNER`.",
            "Owner mismatch",
          ],
          [
            "Node",
            "Run one validator `eth_call` in case the account is a contract.",
            "Validator eth_call",
          ],
          [
            "Program",
            "Return `false` for this key’s signature over the old permit.",
            "Verified: false",
          ],
        ],
      },
      {
        label: "Missing field",
        names: ["Check", "Digest", "Result"],
        steps: [
          [
            "Program",
            "Read `deadline` in the `Permit` type but not in the message.",
            "Missing deadline",
          ],
          ["Program", "Stop before recovery because the data has no EIP-712 digest.", "No digest"],
          ["Program", "Return `false` without a validator call.", "Verified: false"],
        ],
      },
    ],
  },
  "reference/connection": {
    question: "What state does the app get when it looks for a wallet?",
    paths: [
      {
        label: "Approved",
        names: ["Connect", "Accounts", "Chain", "Session"],
        steps: [
          [
            "Program",
            "Pick the first wallet from `Wallets.get` and call `Connection.connect`.",
            "Connection.connect",
          ],
          [
            "Wallet",
            "Prompt through `eth_requestAccounts` and return the approved accounts.",
            "eth_requestAccounts",
          ],
          ["Wallet", "Report the current chain through `eth_chainId`.", "eth_chainId"],
          [
            "Program",
            "Listen for wallet events and return `connected` with accounts and chain.",
            "State: connected",
          ],
        ],
      },
      {
        label: "Refused",
        names: ["Prompt", "Refuse", "Reject", "State"],
        steps: [
          [
            "Program",
            "Show `connecting` for the chosen wallet while its prompt is open.",
            "State: connecting",
          ],
          ["Wallet", "Reject `eth_requestAccounts` with code `4001`.", "User refusal: 4001"],
          ["Program", "Restore the previous state and catch `SignerRejected`.", "SignerRejected"],
          [
            "Program",
            "Read that state with `Connection.get` without another prompt.",
            "Connection.get",
          ],
        ],
      },
      {
        label: "Empty list",
        names: ["State", "Wallets", "Result"],
        steps: [
          [
            "Program",
            "Start the connection layer in its default `disconnected` state.",
            "State: disconnected",
          ],
          ["Service", "Return an empty list from `Wallets.get`.", "Wallets.get → []"],
          [
            "Program",
            "Read `disconnected` from `Connection.get` without a wallet request.",
            "No connection",
          ],
        ],
      },
    ],
  },
  "reference/connection/connect": {
    question: "When does the app prompt for accounts?",
    paths: [
      {
        label: "Connect",
        names: ["Provider", "Accounts", "Chain", "Session", "Address"],
        steps: [
          ["Program", "Set `connecting` and get the selected wallet’s provider.", "Get provider"],
          [
            "Wallet",
            "Prompt with `eth_requestAccounts` and return at least one account.",
            "eth_requestAccounts",
          ],
          ["Wallet", "Answer `eth_chainId` for the new session.", "eth_chainId"],
          ["Program", "Listen to this provider and close any previous session.", "Open session"],
          [
            "Program",
            "Show the first connected account with `Address.checksum`.",
            "Address.checksum",
          ],
        ],
      },
      {
        label: "Reconnect",
        names: ["Restore", "Accounts", "Chain", "Confirm"],
        steps: [
          [
            "Program",
            "Start in `reconnecting` and find the remembered wallet by ID.",
            "Find saved wallet",
          ],
          [
            "Wallet",
            "Return the current accounts via `eth_accounts` without a prompt.",
            "eth_accounts",
          ],
          ["Wallet", "Report the current chain with `eth_chainId`.", "eth_chainId"],
          [
            "Program",
            "Use those answers instead of the stored values and return `connected`.",
            "Session confirmed",
          ],
        ],
      },
      {
        label: "Access revoked",
        names: ["Restore", "Empty", "Close"],
        steps: [
          ["Program", "Find the remembered wallet when `reconnect` runs.", "Find saved wallet"],
          [
            "Wallet",
            "Return `[]` for `eth_accounts` because access was removed.",
            "eth_accounts → []",
          ],
          [
            "Program",
            "Return `disconnected` without asking for the chain or prompting again.",
            "State: disconnected",
          ],
        ],
      },
      {
        label: "Disconnect",
        names: ["Cancel", "Close", "Access"],
        steps: [
          ["Program", "Stop waiting for any open connection prompt.", "Cancel prompt"],
          [
            "Service",
            "Set `disconnected` and close the session to remove its listeners.",
            "Close session",
          ],
          [
            "Program",
            "Leave the wallet’s permissions intact without sending a request.",
            "Access unchanged",
          ],
        ],
      },
    ],
  },
  "reference/connection/cookie": {
    question: "What can a connection cookie restore on the next visit?",
    paths: [
      {
        label: "Write",
        names: ["Convert", "Encode", "Options", "Write"],
        steps: [
          [
            "Program",
            "Turn the connected state into JSON with `Connection.toJson`.",
            "Connection.toJson",
          ],
          ["Program", "Percent-encode the text as the value of `connection`.", "Encode cookie"],
          [
            "Program",
            "Append `Path=/`, `Max-Age=31536000` and `SameSite=Lax` by default.",
            "Cookie attributes",
          ],
          [
            "Program",
            "Assign the string returned by `toCookie` to `document.cookie`.",
            "document.cookie",
          ],
        ],
      },
      {
        label: "Read",
        names: ["Find", "Decode", "Restore", "Display"],
        steps: [
          [
            "Program",
            "Split the `Cookie` header at semicolons and find the first `connection`.",
            "Find connection",
          ],
          ["Program", "Decode its value and validate the JSON with `fromJson`.", "Decode cookie"],
          [
            "Program",
            "Return `reconnecting` with the wallet ID, accounts and chain.",
            "State: reconnecting",
          ],
          ["Program", "Use the address for display, not as proof of identity.", "Display address"],
        ],
      },
      {
        label: "Cut short",
        names: ["Read", "Decode", "Close"],
        steps: [
          ["Program", "Find `connection=%7B%22v%2` among the cookies.", "Truncated cookie"],
          ["Program", "Reject the incomplete percent escape at the end.", "Incomplete escape"],
          [
            "Program",
            "Return `disconnected` without throwing or contacting the wallet.",
            "State: disconnected",
          ],
        ],
      },
    ],
  },
  "reference/connection/json": {
    question: "Why does a saved connection come back as reconnecting?",
    paths: [
      {
        label: "Saved account",
        names: ["Provider", "Check", "Validate", "Restore"],
        steps: [
          [
            "Program",
            "Take the wallet ID `io.metamask`, accounts and chain ID `1`.",
            "io.metamask",
          ],
          [
            "Program",
            "Write version `1` JSON with EIP-55 addresses and no provider.",
            "EIP-55 addresses",
          ],
          [
            "Program",
            "On read, check the version and fields and convert addresses to lowercase.",
            "Validate JSON",
          ],
          [
            "Program",
            "Return `reconnecting`: the wallet has not confirmed the accounts yet.",
            "State: reconnecting",
          ],
        ],
      },
      {
        label: "Disconnected",
        names: ["Watch", "Encode", "Close"],
        steps: [
          [
            "Program",
            "Read the `disconnected` state from `Connection.changes`.",
            "Connection.changes",
          ],
          ["Program", 'Replace the old stored connection with `{"v":1}`.', '{"v":1}'],
          [
            "Program",
            "Read it back as `disconnected`, with no wallet to reconnect.",
            "State: disconnected",
          ],
        ],
      },
      {
        label: "Bad address",
        names: ["Parse", "Invalid", "Close"],
        steps: [
          [
            "Program",
            "Parse a stored connection with an invalid entry in `accounts`.",
            "Parse accounts",
          ],
          [
            "Program",
            "Reject the whole record when that entry is not a 20-byte address.",
            "Invalid address",
          ],
          [
            "Program",
            "Return `disconnected` rather than a partial list or an error.",
            "State: disconnected",
          ],
        ],
      },
    ],
  },
  "reference/connection/layer": {
    question: "What does the connection layer keep for the life of the app?",
    paths: [
      {
        label: "Browser",
        names: ["Start", "Restore", "Confirm", "Listen", "Cleanup"],
        steps: [
          [
            "Program",
            "Build the layer once with a stored connection as `initial`.",
            "Connection.layer",
          ],
          [
            "Service",
            "Start in `reconnecting` without asking the wallet anything.",
            "State: reconnecting",
          ],
          [
            "Wallet",
            "Confirm accounts and chain when the app runs `Connection.reconnect`.",
            "Confirm session",
          ],
          [
            "Service",
            "Track account, chain and disconnect events for that session.",
            "Track events",
          ],
          ["Service", "Remove the listeners when the layer’s scope closes.", "Remove listeners"],
        ],
      },
      {
        label: "Timeout",
        names: ["Wait", "Discover", "Timeout", "Close"],
        steps: [
          [
            "Service",
            "On `reconnect`, wait up to 2 seconds by default for the saved wallet.",
            "Wait 2 seconds",
          ],
          ["Wallet", "Announce the provider just before that wait ends.", "Provider announced"],
          [
            "Service",
            "Allow another 2 seconds for the provider and both answers together.",
            "Second timeout",
          ],
          [
            "Service",
            "Set `disconnected` if the wallet misses that second deadline.",
            "State: disconnected",
          ],
        ],
      },
      {
        label: "Server",
        names: ["Cookie", "Wallets", "Render"],
        steps: [
          ["Program", "Read a saved account from the request cookie as `initial`.", "Read cookie"],
          [
            "Service",
            "Expose `reconnecting` over the fixed list `Wallets.of([])`.",
            "Wallets.of([])",
          ],
          [
            "Program",
            "Render the remembered account without opening a wallet session.",
            "Render address",
          ],
        ],
      },
    ],
  },
  "reference/connection/state": {
    question: "Which wallet events change the state without a request?",
    paths: [
      {
        label: "New account",
        names: ["Event", "Update", "Display"],
        steps: [
          ["Wallet", "Emit `accountsChanged` with a new first account.", "accountsChanged"],
          [
            "Service",
            "Update `accounts` from the event without requesting the list again.",
            "Replace accounts",
          ],
          [
            "Program",
            "Read `accounts[0]` from `Connection.changes` to update the header.",
            "Show accounts[0]",
          ],
        ],
      },
      {
        label: "Empty list",
        names: ["Empty", "Close", "Prompt"],
        steps: [
          [
            "Wallet",
            "Emit `accountsChanged([])` when the last account is removed.",
            "accountsChanged([])",
          ],
          [
            "Service",
            "Set `disconnected` and remove the listeners without `eth_accounts`.",
            "State: disconnected",
          ],
          [
            "Program",
            "Show `Connect a wallet` instead of the previous address.",
            "Connect a wallet",
          ],
        ],
      },
      {
        label: "Lost connection",
        names: ["Event", "Check", "Accounts", "Session"],
        steps: [
          ["Wallet", "Emit `disconnect` after losing the network.", "disconnect"],
          ["Service", "Check once with `eth_accounts` before ending the session.", "eth_accounts"],
          ["Wallet", "Return a nonempty list of accounts.", "Accounts retained"],
          [
            "Service",
            "Keep the state `connected` with the accounts just returned.",
            "Stay connected",
          ],
        ],
      },
      {
        label: "New chain",
        names: ["Event", "Update", "Display"],
        steps: [
          ["Wallet", "Emit `chainChanged` with the new chain ID.", "chainChanged"],
          [
            "Service",
            "Update `chainId` from the event without calling `eth_chainId`.",
            "Update chainId",
          ],
          [
            "Program",
            "Show the new wallet chain without changing the app’s transport.",
            "Show wallet chain",
          ],
        ],
      },
    ],
  },
  "reference/connection/switch-chain": {
    question: "What happens when the wallet is asked to switch to Base?",
    paths: [
      {
        label: "Known chain",
        names: ["Request", "Verify", "Update"],
        steps: [
          ["Program", "Request `wallet_switchEthereumChain` for chain `8453`.", "Switch to Base"],
          ["Wallet", "Switch to Base and confirm `8453` on `eth_chainId`.", "eth_chainId → 8453"],
          [
            "Program",
            "Read `chainId: 8453` from `Connection.get` without changing nodes.",
            "chainId: 8453",
          ],
        ],
      },
      {
        label: "Add Base",
        names: ["Unknown", "Add", "Accept", "Retry", "Verify"],
        steps: [
          [
            "Wallet",
            "Answer the first switch request with `4902`: Base is unknown.",
            "UnknownChain: 4902",
          ],
          [
            "Program",
            "Use the `base` chain’s public URLs for `wallet_addEthereumChain`.",
            "wallet_addEthereumChain",
          ],
          ["Wallet", "Add the chain after the user approves.", "Base added"],
          ["Program", "Ask the wallet to switch to Base once more.", "Retry switch"],
          [
            "Wallet",
            "Confirm `8453` with `eth_chainId` so the state reflects the switch.",
            "eth_chainId → 8453",
          ],
        ],
      },
      {
        label: "ID only",
        names: ["Request", "Unknown", "Error"],
        steps: [
          ["Program", "Call `Connection.switchChain(8453)` with only the ID.", "switchChain(8453)"],
          ["Wallet", "Report that the chain is unknown with code `4902`.", "UnknownChain: 4902"],
          [
            "Program",
            "Fail with `UnknownChain` without offering to add the chain.",
            "UnknownChain",
          ],
        ],
      },
      {
        label: "Still on mainnet",
        names: ["Switch", "Verify", "Update", "Mismatch"],
        steps: [
          ["Wallet", "Acknowledge the request to switch to Base.", "Switch accepted"],
          ["Wallet", "Report chain `1` on the follow-up `eth_chainId`.", "eth_chainId → 1"],
          ["Service", "Record the actual chain `1` in the connection state.", "chainId: 1"],
          [
            "Program",
            "Receive `ChainMismatch` because the wallet is not on `8453`.",
            "ChainMismatch",
          ],
        ],
      },
    ],
  },
  "reference/wallets": {
    question: "How does the picker find wallets without asking for accounts?",
    paths: [
      {
        label: "Announcements",
        names: ["Listen", "Request", "Announce", "Identify", "Update"],
        steps: [
          ["Program", "Listen for `eip6963:announceProvider` on `window`.", "Listen on window"],
          ["Program", "Dispatch `eip6963:requestProvider` once.", "eip6963:requestProvider"],
          [
            "Wallet",
            "Announce the provider and wallet details, including `info.rdns`.",
            "eip6963:announceProvider",
          ],
          [
            "Service",
            "Use `info.rdns` as the ID and replace any entry with the same ID.",
            "ID: info.rdns",
          ],
          [
            "Program",
            "Show the list from `Wallets.changes` without prompting for accounts.",
            "Wallets.changes",
          ],
        ],
      },
      {
        label: "Late announcement",
        names: ["Injected", "Fallback", "Discover", "Remove"],
        steps: [
          [
            "Service",
            "After one event-loop turn, find `window.ethereum` still unannounced.",
            "window.ethereum",
          ],
          ["Program", "Show it as `Browser wallet` with ID `injected`.", "Browser wallet"],
          ["Wallet", "Announce the same provider object under its own name.", "Named provider"],
          [
            "Service",
            "Remove `injected` and publish the named wallet only once.",
            "Remove injected",
          ],
        ],
      },
      {
        label: "Server",
        names: ["Server", "Setup", "Result"],
        steps: [
          ["Program", "Build `Wallets.browser` where there is no `window`.", "No window"],
          [
            "Service",
            "Use a fixed empty list instead of installing an event listener.",
            "Wallets.of([])",
          ],
          [
            "Program",
            "Receive `[]` once from `Wallets.changes`, then the stream ends.",
            "Empty list",
          ],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
