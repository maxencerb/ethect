import type { Trace } from "./trace.ts";

export const signing = {
  "reference/sign-only": {
    question: "What does the sign-in example ask of the signer?",
    paths: [
      {
        label: "Wallet",
        summary: "Read the wallet account and ask it to sign the login message.",
        demo: {
          api: "Signer.signMessage → wallet",
          moves: [
            ["Wallet", "eth_accounts", "Account", "0xf39f…2266"],
            ["pack", ["Sign in as", "0xf39f…2266"], "Message", "64 bytes"],
            ["Wallet", "eth_accounts", "Account", "0xf39f…2266"],
            ["Wallet", "personal_sign", "Signature", "0x85…1c"],
            ["pack", ["0xf39f…2266", "0x85…1c"], "Message", "Signed"],
          ],
        },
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
        summary: "Derive the account and sign the same message entirely in the process.",
        demo: {
          api: "Signer.signMessage → local key",
          moves: [
            ["hash", "key → public", "Account", "0xf39f…2266"],
            ["hash", ["EIP-191", "64 bytes"], "Digest", "0xdfcc…ab68"],
            ["sign", "0xdfcc…ab68", "Signature", "0x85…1c"],
            ["pack", ["0xf39f…2266", "0x85…1c"], "Signature", "65 bytes"],
          ],
        },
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
  "reference/sign-only/connected": {
    question: "Which wallet signs the login message?",
    paths: [
      {
        label: "Connected",
        summary: "Sign in with the active wallet session.",
        demo: {
          api: "SignOnly.connected() → signMessage",
          moves: [
            ["store", "account A", "Address", "0xf39f…2266"],
            ["pack", ["wallet A", "account A"], "Session", "Active"],
            ["Wallet", "personal_sign", "Signature", "0x8d53…1b"],
            ["store", "0x8d53…1b", "Signature", "65 bytes"],
          ],
        },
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
        summary: "Wait for the wallet to confirm the saved account before signing.",
        demo: {
          api: "SignOnly.connected() → reconnect",
          moves: [
            ["decode", "cookie", "Address", "0xf39f…2266"],
            ["wait", "reconnect", "Session", "Waiting"],
            ["Wallet", "eth_accounts", "Session", "Account A"],
            ["pack", ["18 bytes", "account A"], "Sign", "Ready"],
            ["Wallet", "personal_sign", "Sign", "0x8d53…1b"],
          ],
        },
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
        summary: "See why an address in storage cannot sign by itself.",
        demo: {
          api: "SignOnly.connected() → Disconnected",
          moves: [
            ["decode", "cookie", "Address", "0xf39f…2266"],
            ["test", ["stored A", "no session"], "Session", "Missing", true],
            ["store", "No signer", "Error", "Offline", true],
          ],
        },
        names: ["Stored", "Session", "Close"],
        steps: [
          [
            "Program",
            "Read the remembered account from a `Reconnecting` state.",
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
  "reference/sign-only/from-sign": {
    question: "What does the KMS see when it signs an order?",
    paths: [
      {
        label: "Matching key",
        summary: "Recover the missing parity bit from the remote signature and expected address.",
        demo: {
          api: "SignOnly.fromSign → signTypedData",
          moves: [
            ["hash", ["EIP-712", "order"], "Digest", "0x7d…24"],
            ["KMS", "0x7d…24", "Signature", "r ‖ s"],
            ["select", ["parity 0", "parity 1"], "Desk", "parity 1"],
            ["pack", ["r", "s", "v = 28"], "Signature", "65 bytes"],
          ],
        },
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
        summary: "Try both parities and reject a signature from a different key.",
        demo: {
          api: "SignOnly.fromSign → InvalidKey",
          moves: [
            ["store", "0x7d…24", "Digest", "0x7d…24"],
            ["KMS", "0x7d…24", "Key", "Other key"],
            ["test", ["parity 0", "parity 1"], "Desk", "No match", true],
            ["store", "No match", "Key", "InvalidKey", true],
          ],
        },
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
  "reference/sign-only/make": {
    question: "What does the device get to sign, and what gets checked?",
    paths: [
      {
        label: "Message",
        summary: "Compare the digest a key signs with the message a device receives.",
        demo: {
          api: "SignOnly.make → signMessage",
          moves: [
            ["hash", ["EIP-191", "hello"], "Digest", "0x50b2…7750"],
            ["decode", "hello", "Input", "0x6865…6f"],
            ["Device", "0x6865…6f", "Signature", "65 bytes"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Signature", "Verified"],
          ],
        },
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
        summary: "Compare the typed data shown for approval with its EIP-712 digest.",
        demo: {
          api: "SignOnly.make → signTypedData",
          moves: [
            ["hash", ["EIP-712", "order"], "Digest", "0x988a…041e"],
            ["pack", ["maker", "1000000n", "expiry"], "Input", "Order"],
            ["Device", "Order", "Signature", "0x2f72…1b"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Signature", "Verified"],
          ],
        },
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
  "reference/keystore": {
    question: "How does a password give back the key of a file?",
    paths: [
      {
        label: "Decrypt",
        summary: "Check the password against the file, then decrypt the key.",
        demo: {
          api: "Keystore.decrypt(file, password)",
          moves: [
            ["test", ["65536 rounds", "4194304 at most"], "Derived", "Accepted"],
            ["hash", ["password", "salt"], "Derived", "32 bytes"],
            ["hash", ["16 bytes", "0x4ebb…eb30"], "Mac", "0x5da7…c80c"],
            ["decode", "0x4ebb…eb30", "Key", "Hidden"],
            ["hash", "public key", "Key", "0xf39f…2266"],
          ],
        },
        names: ["Read", "Derive", "Mac", "Decrypt", "Address"],
        steps: [
          ["Program", "Read each field of the file, and what it asks for.", "Read the file"],
          ["Program", "Make 32 bytes of the password with scrypt: the slow step.", "scrypt"],
          [
            "Program",
            "Hash 16 of them with the encrypted key, and compare with the `mac` of the file.",
            "Check the password",
          ],
          ["Program", "Decrypt the key with the 16 others, into a `Redacted`.", "AES-128-CTR"],
          [
            "Program",
            "Derive the address of the key. It is the one the file names, when it names one.",
            "Check the address",
          ],
        ],
      },
      {
        label: "Wrong password",
        summary: "Refuse the password before anything is decrypted.",
        demo: {
          api: "Keystore.decrypt → WrongPassword",
          moves: [
            ["hash", ["wrong password", "salt"], "Derived", "32 bytes"],
            ["test", ["0x91c2…07de", "0x5da7…c80c"], "Mac", "Different", true],
            ["store", "WrongPassword", "Error", "KeystoreError", true],
          ],
        },
        names: ["Derive", "Mac", "Reject"],
        steps: [
          ["Program", "Make 32 bytes of the password with scrypt.", "scrypt"],
          ["Program", "Their hash is not the `mac` of the file.", "Check the password"],
          ["Program", "Fail with `WrongPassword`. Nothing was decrypted.", "WrongPassword"],
        ],
      },
      {
        label: "Encrypt",
        summary: "Write a new file with a salt of its own.",
        demo: {
          api: "Keystore.encrypt(key, password)",
          moves: [
            ["store", "random", "Derived", "Salt"],
            ["hash", ["password", "salt"], "Derived", "32 bytes"],
            ["encode", "key", "File", "0x4ebb…eb30"],
            ["pack", ["cipher", "salt", "mac"], "File", "JSON"],
          ],
        },
        names: ["Salt", "Derive", "Encrypt", "Write"],
        steps: [
          ["Program", "Draw a new salt.", "Random bytes"],
          ["Program", "Make 32 bytes of the password with the scrypt of geth.", "scrypt"],
          ["Program", "Encrypt the key with 16 of them.", "AES-128-CTR"],
          [
            "Program",
            "Write what decrypts it as JSON, and never the password.",
            "Text of the file",
          ],
        ],
      },
    ],
  },
  "reference/sign-only/page": {
    question: "What does a page that signs in do with its wallets?",
    paths: [
      {
        label: "Next visit",
        summary: "Find the wallet of the last visit, then sign with it.",
        demo: {
          api: "SignOnly.page({ wallets })",
          moves: [
            ["Wallet", "eth_accounts", "Account", "0xf39f…2266"],
            ["store", "0xf39f…2266", "State", "Connected"],
            ["Wallet", "personal_sign", "Signature", "0x5a5a…1b"],
          ],
        },
        names: ["Ask", "Connect", "Sign"],
        steps: [
          [
            "Wallet",
            "The one the cookie remembers answers `eth_accounts` without a prompt.",
            "eth_accounts",
          ],
          ["Program", "Become `Connected`.", "State: Connected"],
          ["Wallet", "Ask its user to sign the message. Nothing is sent.", "personal_sign"],
        ],
      },
      {
        label: "remember: false",
        summary: "Read no cookie, and ask no wallet before a click.",
        demo: {
          api: "SignOnly.page({ wallets, remember: false })",
          moves: [
            ["store", "MetaMask, Rabby", "Wallets", "2"],
            ["store", "{}", "State", "Disconnected"],
          ],
        },
        names: ["List", "Start"],
        steps: [
          ["Program", "Build the `wallets`: the browser lists what is installed.", "Wallets"],
          ["Program", "Start as `Disconnected`, and wait for a click.", "Connection.layer()"],
        ],
      },
    ],
  },
  "reference/sign-only/private-key": {
    question: "How does one key sign both values without a node?",
    paths: [
      {
        label: "Valid key",
        summary: "Derive the address and sign a message and an order with one key.",
        demo: {
          api: "SignOnly.privateKey → hello + order",
          moves: [
            ["hash", "public key", "Owner", "0xf39f…2266"],
            ["sign", "hello", "Message", "65 bytes"],
            ["hash", ["Exchange", "order"], "Typed", "0x988a…041e"],
            ["sign", "0x988a…041e", "Typed", "0x2f72…1b"],
            ["pack", ["message", "typed"], "Typed", "65 bytes"],
          ],
        },
        names: ["Address", "Message", "Digest", "Order", "Return"],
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
          ["Signer", "Hash `order` under EIP-712 without looking up its chain.", "Hash order"],
          ["Signer", "Sign that digest with the same key and wipe the bytes again.", "Sign order"],
          ["Program", "Return the two signatures as `{ message, typed }`.", "Two signatures"],
        ],
      },
      {
        label: "Invalid key",
        summary: "Reject the key during setup before signing any data.",
        demo: {
          api: "SignOnly.privateKey → InvalidKey",
          moves: [
            ["store", "Redacted", "Key", "Hidden"],
            ["test", ["31 bytes", "32 needed"], "Length", "31", true],
            ["store", "31 bytes", "Error", "InvalidKey", true],
          ],
        },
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
  "reference/sign-only/wallet": {
    question: "When does the wallet need to change chains to sign?",
    paths: [
      {
        label: "Message",
        summary: "Ask the wallet to sign the UTF-8 bytes of a message.",
        demo: {
          api: "SignOnly.wallet → personal_sign",
          moves: [
            ["decode", "Sign in as…", "Text", "0x5369…36"],
            ["pack", ["0x5369…36", "0xf39f…2266"], "Request", "2 params"],
            ["Wallet", "personal_sign", "Signature", "65 bytes"],
          ],
        },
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
        summary: "Move to the requested chain before showing a typed-data prompt.",
        demo: {
          api: "SignOnly.wallet → signTypedData",
          moves: [
            ["pack", ["Order", "chain 1"], "Target", "1"],
            ["Wallet", "eth_chainId", "Chain", "8453"],
            ["Wallet", "switch 0x1", "Chain", "Switching"],
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["Wallet", "Order JSON", "Signature", "0x2f72…1b"],
          ],
        },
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
        summary: "Keep the current chain and reject a mismatched request.",
        demo: {
          api: 'SignOnly.wallet → onWrongChain: "fail"',
          moves: [
            ["store", "chain 1", "Target", "1"],
            ["Wallet", "eth_chainId", "Chain", "8453"],
            ["test", ["8453", "1"], "Prompt", "Blocked", true],
          ],
        },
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
        summary: "Sign the transfer in the process and broadcast its bytes.",
        demo: {
          api: "Signer.privateKey → Tx.submit",
          moves: [
            ["pack", ["1 USDC", "chain 1"], "Payment", "Prepared"],
            ["Node", "fees + gas", "Nonce", "7"],
            ["sign", "nonce 7", "Raw", "0x02…ab"],
            ["Node", "0x02…ab", "Payment", "0x9f…1a"],
            ["store", "0x9f…1a", "Payment", "Pending"],
          ],
        },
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
        summary: "Send a digest to a key service and verify its answer before broadcast.",
        demo: {
          api: "Signer.fromSign → Tx.submit",
          moves: [
            ["hash", ["nonce 7", "1 USDC"], "Digest", "0x37…d2"],
            ["KMS", "0x37…d2", "Signed", "r ‖ s"],
            ["pack", ["r ‖ s", "parity 0"], "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "Hash", "0x9f…1a"],
          ],
        },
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
        summary: "Let the wallet submit the transfer after checking its chain.",
        demo: {
          api: "Signer.wallet → Tx.submit",
          moves: [
            ["pack", ["Bob", "1 USDC"], "Calls", "1"],
            ["Wallet", "eth_chainId", "Chain", "0x1"],
            ["Wallet", "send 1 USDC", "Hash", "0xa1…7e"],
            ["store", "0xa1…7e", "Calls", "1 pending"],
          ],
        },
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
        summary: "Read the locally derived address and its signing capabilities.",
        demo: {
          api: "Signer.capabilities({ chainId: 8453 })",
          moves: [
            ["hash", "public key", "Account", "0xf39f…2266"],
            ["pack", ["0xf39f…2266", "8453"], "Chain", "Base"],
            ["decode", "local key", "Unattended", "true"],
          ],
        },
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
        summary: "Discover the active account and cache the wallet’s capabilities.",
        demo: {
          api: "Signer.accounts → Signer.capabilities",
          moves: [
            ["Wallet", "eth_accounts", "Accounts", "[A, B]"],
            ["select", ["A", "B"], "Account", "A"],
            ["Node", "eth_chainId", "Chain", "8453"],
            ["Wallet", "A · Base", "Account", "Atomic ✓"],
            ["store", "Atomic ✓", "Accounts", "Cached"],
          ],
        },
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
        summary: "Ask for the current address when the wallet exposes no accounts.",
        demo: {
          api: "Signer.address",
          moves: [
            ["store", "accounts[0]", "Requested", "First"],
            ["Wallet", "eth_accounts", "Accounts", "[]"],
            ["decode", "[]", "Result", "Unauthorized", true],
          ],
        },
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
        summary: "Use the first signer when the program leaves the sender unspecified.",
        demo: {
          api: "Signer.all → signMessage",
          moves: [
            ["queue", ["hot", "desk"], "Keys", "2"],
            ["select", ["hot", "desk"], "From", "hot"],
            ["test", ["hot", "first key"], "From", "hot ✓"],
            ["sign", "from hot key", "Signature", "65 bytes"],
          ],
        },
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
        summary: "Route a request from the treasury account to its own key service.",
        demo: {
          api: "Signer.all → from: treasury",
          moves: [
            ["store", "treasury", "From", "treasury"],
            ["test", ["hot", "treasury"], "Key", "Skip hot", true],
            ["select", ["hot", "treasury"], "Key", "treasury"],
            ["KMS", "sign digest", "Signature", "r ‖ s"],
            ["test", ["treasury", "recovered"], "Signature", "Verified"],
          ],
        },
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
        summary: "Reject an address that none of the signers controls.",
        demo: {
          api: "Signer.all → unknown sender",
          moves: [
            ["store", "Alice", "From", "Alice"],
            ["test", ["Alice", "hot or desk"], "Match", "None", true],
            ["store", "No signer", "Error", "Unauthorized", true],
          ],
        },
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
        summary: "Submit with the account in the active session.",
        demo: {
          api: "Signer.connected() → Tx.submit",
          moves: [
            ["pack", ["Alice", "chain 1"], "Sender", "Alice"],
            ["store", "wallet A", "Session", "Active"],
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["Wallet", "send 1 wei", "Session", "0xa1…7e"],
            ["store", "0xa1…7e", "Session", "Pending"],
          ],
        },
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
        summary: "Switch providers and send from the replacement account.",
        demo: {
          api: "Signer.connected() → switch wallet",
          moves: [
            ["select", ["wallet A", "wallet B"], "Wallet", "wallet B"],
            ["store", "close A", "Listeners", "A off"],
            ["decode", "wallet B", "From", "0x7099…79c8"],
            ["pack", ["wallet B", "0x7099…79c8"], "Listeners", "B on"],
          ],
        },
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
        summary: "See what happens when the saved wallet no longer exposes an account.",
        demo: {
          api: "Signer.connected() → reconnect",
          moves: [
            ["decode", "cookie", "From", "Alice"],
            ["wait", "reconnect", "Session", "Waiting"],
            ["Wallet", "eth_accounts", "Session", "[]"],
            ["store", "No account", "Payment", "Blocked", true],
          ],
        },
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
            "Return no accounts, leaving the connection `Disconnected`.",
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
        summary: "Sign a message digest remotely and recover the parity bit.",
        demo: {
          api: 'Signer.fromSign → signMessage("hello")',
          moves: [
            ["hash", ["EIP-191", "5 · hello"], "Digest", "0x50b2…7750"],
            ["KMS", "0x50b2…7750", "Signed", "r ‖ s"],
            ["select", ["parity 0", "parity 1"], "Key", "parity 0"],
            ["pack", ["r", "s", "v = 27"], "Signed", "65 bytes"],
          ],
        },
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
        summary: "Prepare the transaction locally and send only its digest to the signer.",
        demo: {
          api: "Signer.fromSign → Tx.submit",
          moves: [
            ["Node", "prepare tx", "Nonce", "7"],
            ["hash", ["nonce 7", "1 USDC"], "Digest", "0x37…d2"],
            ["KMS", "0x37…d2", "Signed", "r ‖ s"],
            ["pack", ["r ‖ s", "parity 0"], "Signed", "0x02…ab"],
            ["Node", "0x02…ab", "Signed", "0x9f…1a"],
          ],
        },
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
        summary: "Check a device’s signature before broadcasting the transaction.",
        demo: {
          api: "Signer.make(account) → submit",
          moves: [
            ["pack", ["chain 1", "gas 21000", "nonce 7"], "Nonce", "7"],
            ["Device", "unsigned tx", "Signature", "65 bytes"],
            ["test", ["key A", "account A"], "Signature", "Verified"],
            ["pack", ["unsigned tx", "signature"], "Tx", "0x02…ab"],
            ["Node", "0x02…ab", "Tx", "0x9f…1a"],
          ],
        },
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
        summary: "Release the reserved nonce when the device declines the request.",
        demo: {
          api: "Signer.make(account) → refusal",
          moves: [
            ["store", "7", "Nonce", "Reserved 7"],
            ["Device", "sign nonce 7", "Reply", "Refused", true],
            ["store", "release 7", "Nonce", "Free 7"],
            ["decode", "Refused", "Error", "Rejected", true],
          ],
        },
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
        summary: "Start from the pending count and advance the counter after acceptance.",
        demo: {
          api: "Signer.Nonces.serial",
          moves: [
            ["pack", ["Alice", "Base"], "Counter", "Alice · 8453"],
            ["Node", "pending count", "Next", "7"],
            ["sign", "nonce 7", "Tx", "0x02…ab"],
            ["Node", "0x02…ab", "Tx", "0x9f…1a"],
            ["pack", ["7", "+ 1"], "Next", "8"],
          ],
        },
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
        summary: "Retry identical bytes and check whether the original hash is already known.",
        demo: {
          api: "Signer.Nonces.serial → lost reply",
          moves: [
            ["store", "0x02…ab", "Hash", "0x9f…1a"],
            ["wait", "200 ms", "Retry", "Same bytes"],
            ["Node", "0x02…ab", "Reply", "Low nonce", true],
            ["Node", "0x9f…1a", "Reply", "Found"],
            ["store", "0x9f…1a", "Hash", "0x9f…1a"],
          ],
        },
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
        summary: "Sign once more when a block shows another transaction at the nonce.",
        demo: {
          api: "Signer.Nonces.serial → retry once",
          moves: [
            ["Node", "nonce 7", "Reply", "Too low", true],
            ["Node", "what is at 7?", "Reply", "0x4b…c3"],
            ["Node", "pending count", "Next", "9"],
            ["sign", "nonce 9", "Retry", "0x02…af"],
          ],
        },
        names: ["Conflict", "Look", "Refresh", "Retry"],
        steps: [
          ["Node", "Refuse the transaction because its nonce is too low.", "Nonce too low"],
          [
            "Node",
            "Show a block with another transaction of the account at this nonce.",
            "Another transaction",
          ],
          ["Signer", "Read the pending count again and skip the used nonces.", "Refresh count"],
          ["Signer", "Sign at the new nonce and try the send once more.", "Retry once"],
        ],
      },
      {
        label: "Forgotten transaction",
        summary: "Send the same bytes again when a reorg freed an earlier nonce.",
        demo: {
          api: "Tx.submit after a reorg",
          moves: [
            ["Node", "reorg", "Nonce 7", "Free", true],
            ["Node", "pending count", "Expects", "7"],
            ["store", "0x02…ab", "Tx", "Kept"],
            ["Node", "0x02…ab", "Nonce 7", "0x9f…1a"],
            ["sign", "nonce 8", "Tx", "0x02…af"],
          ],
        },
        names: ["Reorg", "Count", "Bytes", "Resend", "Go on"],
        steps: [
          ["Node", "Take back the block that held the transaction at nonce 7.", "Nonce 7 is free"],
          [
            "Node",
            'Answer 7 to `eth_getTransactionCount(account, "pending")`, asked beside the fees.',
            "eth_getTransactionCount",
          ],
          ["Signer", "Find the signed bytes last accepted at nonce 7.", "Kept bytes"],
          ["Node", "Accept the same bytes again: the same hash as before.", "Same hash"],
          ["Signer", "Sign and send the new transaction at nonce 8.", "Next nonce"],
        ],
      },
      {
        label: "Pipelined gap",
        summary: "Repair a gap in a sequence of concurrent sends with a self-transfer.",
        demo: {
          api: 'Signer.Nonces.pipelined → gap: "fill"',
          moves: [
            ["queue", ["7", "8", "9"], "Limit", "16"],
            ["Node", "7, 8, 9", "Nonce 8", "Refused", true],
            ["queue", ["7", "?", "9"], "Gap", "8"],
            ["Node", "self · 8", "Nonce 8", "Accepted"],
            ["chain", ["7", "8", "9"], "Gap", "Filled"],
          ],
        },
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
        summary: "Prepare and broadcast a payment, then follow its hash to a receipt.",
        demo: {
          api: "Signer.privateKey → Tx.send",
          moves: [
            ["pack", ["TO", "10¹⁵ wei"], "Value", "0.001 ETH"],
            ["Node", "fee + gas", "Nonce", "7"],
            ["sign", "nonce 7", "Tx", "0x02…ab"],
            ["Node", "0x02…ab", "Tx", "0x9f…1a"],
            ["Node", "0x9f…1a", "Tx", "Mined #105"],
          ],
        },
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
        summary: "Simulate calls together before broadcasting them with consecutive nonces.",
        demo: {
          api: "Signer.privateKey → Tx.submit",
          moves: [
            ["Node", "simulate × 2", "Gas used", "40k · 60k"],
            ["pack", ["40k · 60k", "× 1.5"], "Limits", "60k · 90k"],
            ["queue", ["7", "8"], "Sent", "2"],
            ["Node", "2 raw tx", "Sent", "0xa1 · 0xd8"],
            ["queue", ["7:a1", "8:d8"], "Sent", "2 pending"],
          ],
        },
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
        summary: "See why an unsuccessful estimate stops the send before signing.",
        demo: {
          api: "Signer.privateKey → estimateGas",
          moves: [
            ["store", "no limit", "Gas", "Unset"],
            ["Node", "estimateGas", "Estimate", "Reverted", true],
            ["decode", "Reverted", "Signatures", "0", true],
          ],
        },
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
        summary: "Sign a UTF-8 string with the Ethereum message prefix.",
        demo: {
          api: 'Signer.signMessage("I agree to the terms")',
          moves: [
            ["decode", "I agree to…", "UTF-8", "20 bytes"],
            ["hash", ["EIP-191", "20", "0x4920…73"], "Digest", "0x3d67…c1ed"],
            ["sign", "0x3d67…c1ed", "Signature", "r ‖ s ‖ v"],
            ["pack", ["32 + 32", "+ 1"], "Signature", "65 bytes"],
          ],
        },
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
        summary: "Sign two bytes directly and compare the encoded length.",
        demo: {
          api: 'Signer.signMessage({ raw: "0x1234" })',
          moves: [
            ["pack", ["0x12", "0x34"], "Raw", "2 bytes"],
            ["hash", ["EIP-191", "2", "0x1234"], "Digest", "0x456d…65c5"],
            ["sign", "0x456d…65c5", "Signature", "65 bytes"],
          ],
        },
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
        summary: "Ask the treasury account to sign through the wallet.",
        demo: {
          api: "Signer.signMessage → from: treasury",
          moves: [
            ["decode", "approved", "Bytes", "0x6170…64"],
            ["pack", ["0x6170…64", "treasury"], "Account", "treasury"],
            ["Wallet", "personal_sign", "Signature", "65 bytes"],
          ],
        },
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
        summary: "Fill in missing fees, gas and nonce before returning signed bytes.",
        demo: {
          api: "Signer.signTransaction(transfer)",
          moves: [
            ["pack", ["TO", "10¹⁵ wei"], "Tx", "0.001 ETH"],
            ["Node", "estimateGas", "Gas", "21000n"],
            ["Node", "pending count", "Nonce", "7"],
            ["sign", "nonce 7", "Tx", "0x02…ab"],
            ["pack", ["raw + hash", "nonce 7", "chain 1"], "Tx", "Signed"],
          ],
        },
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
        summary: "Keep the supplied fields and sign without submitting.",
        demo: {
          api: "Signer.signTransaction → gas: 200_000n",
          moves: [
            ["store", "mainnet", "Chain", "1"],
            ["pack", ["gas 200000", "nonce 7", "fees"], "Nonce", "7"],
            ["sign", "nonce 7", "Raw", "0x02…cd"],
            ["store", "0x02…cd", "Raw", "0x02…cd"],
          ],
        },
        names: ["Chain", "Gas", "Sign", "Bytes"],
        steps: [
          ["Transport", "Supply the chain ID for the encoded call.", "Transport.chainId"],
          [
            "Signer",
            "Use the supplied nonce, `200_000n` gas and both fee fields as given.",
            "Gas: 200_000n",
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
        summary: "Ask the wallet for a signed transaction and compute its hash.",
        demo: {
          api: "Signer.signTransaction → wallet",
          moves: [
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["Wallet", "sign tx", "Raw", "0x02…ab"],
            ["decode", "0x02…ab", "Chain", "1 · nonce 7"],
            ["hash", "0x02…ab", "Hash", "0x9f…1a"],
          ],
        },
        names: ["Chain", "Sign", "Check", "Hash"],
        steps: [
          ["Wallet", "Confirm the transport’s chain with `eth_chainId`.", "eth_chainId"],
          ["Wallet", "Return signed bytes through `eth_signTransaction`.", "eth_signTransaction"],
          [
            "Program",
            "Read the nonce, and check the chain and the call against what was asked.",
            "Nonce, chain, call",
          ],
          ["Program", "Hash the returned bytes without sending them to a node.", "Hash raw bytes"],
        ],
      },
      {
        label: "Unsupported wallet",
        summary: "Handle a wallet that cannot sign without broadcasting.",
        demo: {
          api: "Signer.signTransaction → unsupported",
          moves: [
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["Wallet", "sign tx", "Reply", "4200", true],
            ["decode", "4200", "Broadcast", "None", true],
          ],
        },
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
            "Fail with `TxUnsupported` reason `Signing` without broadcasting.",
            "TxUnsupported",
          ],
        ],
      },
    ],
  },
  "reference/signer/typed-data": {
    question: "How does one struct serve the wallet and the contract?",
    paths: [
      {
        label: "Sign",
        summary: "Write the data to sign from the struct, then give it to the signer.",
        demo: {
          api: "Order({ domain, message })",
          moves: [
            ["pack", ["Order", "4 fields"], "Types", "Order"],
            ["pack", ["Exchange v1", "chain 1", "1000000n"], "Data", "Typed data"],
            ["Wallet", "sign Order", "Signature", "0x2f72…1b"],
          ],
        },
        names: ["Declare", "Fill", "Sign"],
        steps: [
          ["Program", "Declare `Order` once, with its four fields in order.", "TypedData.make"],
          [
            "Program",
            "Call it with a domain and a message. The compiler checked both.",
            "Domain + message",
          ],
          ["Wallet", "Show the fields and return the signature on approval.", "Signature"],
        ],
      },
      {
        label: "Encode",
        summary: "Give the same struct to the contract that checks the signature.",
        demo: {
          api: "fill(order, signature)",
          moves: [
            ["pack", ["Order", "bytes"], "Inputs", "fill"],
            ["pack", ["order", "0x2f72…1b"], "Data", "calldata"],
            ["Node", "raw fill", "Order", "Filled"],
          ],
        },
        names: ["Declare", "Encode", "Send"],
        steps: [
          [
            "Program",
            "Use `Order` as an input of the function: it is a type of `Abi`.",
            "inputs: [Order, bytes]",
          ],
          [
            "Program",
            "Encode the message that was signed, with its signature.",
            "fill(order, signature)",
          ],
          ["Node", "The contract hashes the same struct and accepts the order.", "Order filled"],
        ],
      },
      {
        label: "Too large",
        summary: "See where a value the compiler cannot check is refused.",
        demo: {
          api: "Order → expiry 2⁴⁸",
          moves: [
            ["pack", ["maker", "expiry 2⁴⁸"], "Data", "Typed data"],
            ["test", ["uint48", "2⁴⁸"], "Digest", "None", true],
            ["store", "expiry", "Error", "SignerError", true],
          ],
        },
        names: ["Fill", "Check", "Reject"],
        steps: [
          ["Program", "Fill the struct with an `expiry` of 49 bits.", "expiry: 2 ** 48"],
          ["Signer", "Find that it is no `uint48` while computing the digest.", "Not a uint48"],
          [
            "Program",
            "Receive a `SignerError` that names the field. The user saw nothing.",
            "SignerError",
          ],
        ],
      },
    ],
  },
  "reference/signer/sign-typed-data": {
    question: "How does the order become an EIP-712 signature?",
    paths: [
      {
        label: "Local key",
        summary: "Hash the order and its domain before signing with the maker’s key.",
        demo: {
          api: "Signer.signTypedData(Order({ … }))",
          moves: [
            ["pack", ["maker", "1000000n", "expiry"], "Order", "1 USDC"],
            ["hash", ["Exchange v1", "chain 1", "0x5fbd…"], "Domain", "0x0732…2e29"],
            ["hash", ["0x1901", "0x0732…2e29", "0xe049…5404"], "Digest", "0x988a…041e"],
            ["sign", "0x988a…041e", "Order", "0x2f72…1b"],
          ],
        },
        names: ["Order", "Domain", "Digest", "Sign"],
        steps: [
          ["Program", "Build `Order` for `1_000_000n` units of USDC.", "Order: 1_000_000n"],
          [
            "Program",
            "Derive `EIP712Domain` from the domain of the exchange and check the fields.",
            "EIP712Domain",
          ],
          [
            "Program",
            "Hash `0x1901`, the domain separator and the order hash together.",
            "EIP-712 digest",
          ],
          [
            "Signer",
            "Sign the digest with the maker’s key and return the signature.",
            "Maker signature",
          ],
        ],
      },
      {
        label: "Wallet",
        summary: "Show the complete order in the wallet on the matching chain.",
        demo: {
          api: "Signer.signTypedData → wallet",
          moves: [
            ["decode", "1000000n", "JSON", '"1000000"'],
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["pack", ["maker", "JSON"], "Prompt", "Order"],
            ["Wallet", "sign Order", "Prompt", "0x2f72…1b"],
          ],
        },
        names: ["Encode", "Chain", "Request", "Approve"],
        steps: [
          [
            "Program",
            "Check the order and write its big integers as decimal strings in JSON.",
            "Order JSON",
          ],
          ["Wallet", "Confirm chain `1`, the chain in the domain.", "chainId: 1"],
          [
            "Signer",
            "Pass the maker and the JSON to `eth_signTypedData_v4`.",
            "eth_signTypedData_v4",
          ],
          ["Wallet", "Show the fields and return the signature on approval.", "Approve order"],
        ],
      },
      {
        label: "Missing field",
        summary: "See how an omitted expiry prevents signing.",
        demo: {
          api: "Signer.signTypedData → no expiry",
          moves: [
            ["pack", ["maker", "sell", "amount"], "Expiry", "Missing"],
            ["test", ["Order", "no expiry"], "Digest", "None", true],
            ["store", "Missing field", "Error", "Unknown", true],
          ],
        },
        names: ["Input", "Check", "Reject"],
        steps: [
          ["Program", "Declare `expiry` in `Order` but omit it from the message.", "Omit expiry"],
          [
            "Signer",
            "Find that `Order.expiry` is missing while computing the digest.",
            "Missing expiry",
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
        summary: "Read the connected account and look up its balance at the node.",
        demo: {
          api: "Signer.wallet → Eth.getBalance",
          moves: [
            ["Wallet", "eth_accounts", "Account", "0xf39f…2266"],
            ["store", "0xf39f…2266", "Query", "latest"],
            ["Mainnet", "getBalance", "Balance", "2 ETH"],
            ["pack", ["0xf39f…2266", "2 ETH"], "Query", "Done"],
          ],
        },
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
        summary: "Ask the wallet to send one payment and wait for its receipt.",
        demo: {
          api: "Signer.wallet → Tx.send",
          moves: [
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["pack", ["Bob", "gas 210000"], "Gas", "210000n"],
            ["Wallet", "send 1 wei", "Tx", "0x9f…1a"],
            ["Node", "0x9f…1a", "Tx", "Mined #105"],
          ],
        },
        names: ["Chain", "Send", "Hash", "Receipt"],
        steps: [
          ["Wallet", "Confirm the payment’s chain through `eth_chainId`.", "eth_chainId"],
          [
            "Signer",
            "Send one `eth_sendTransaction` request with the given `210_000n` gas.",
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
        summary: "Submit calls together and track them by their wallet batch ID.",
        demo: {
          api: "Signer.wallet → Tx.wait(handle)",
          moves: [
            ["Wallet", "capabilities", "Atomic", "true"],
            ["Wallet", "sendCalls", "Batch", "ID 0x7"],
            ["store", "ID 0x7", "Status", "Pending"],
            ["Wallet", "status 0x7", "Batch", "0x9f…1a"],
            ["Node", "0x9f…1a", "Status", "Mined #105"],
          ],
        },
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
    question: "How do the signature bytes become three numbers?",
    paths: [
      {
        label: "Example signature",
        summary: "Split the signature, check its two numbers and read its parity.",
        demo: {
          api: "Signature.fromHex(signature)",
          moves: [
            ["queue", ["r:32", "s:32", "v:1"], "Bytes", "65"],
            ["test", ["0 < r < n", "0 < s < n"], "Scalars", "In range"],
            ["decode", "v = 0x1b", "Parity", "0"],
            ["pack", ["r", "s", "0"], "Parity", "r · s · yParity"],
          ],
        },
        names: ["Split", "Check", "Parity", "Give"],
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
          ["Program", "Give `r` and `s` as `bigint`, with the parity.", "r · s · yParity"],
        ],
      },
      {
        label: "High s",
        summary: "Normalize a high scalar and adjust the parity with it.",
        demo: {
          api: "Signature.fromHex → Signature.toHex",
          moves: [
            ["decode", "0x1c", "Parity", "1"],
            ["test", ["s > n / 2", "high s"], "Scalar", "High s"],
            ["pack", ["n − s", "1 − parity"], "Parity", "0"],
            ["pack", ["r", "n − s", "0x1b"], "Output", "Low s"],
          ],
        },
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
        summary: "Reject a signature that lacks a recovery byte.",
        demo: {
          api: "Signature.fromHex → 64 bytes",
          moves: [
            ["queue", ["r:32", "s:32"], "Bytes", "64"],
            ["test", ["64 bytes", "65 needed"], "Parity", "Missing", true],
            ["store", "Missing v", "Result", "Error", true],
          ],
        },
        names: ["Split", "Check", "Reject"],
        steps: [
          ["Program", "Read two valid numbers, `r` and `s`.", "Read r‖s"],
          ["Program", "Find no final `v` byte to determine the parity.", "Missing v"],
          ["Program", "Fail with `SignatureError` instead of guessing a parity.", "SignatureError"],
        ],
      },
    ],
  },
  "reference/signature/hash-message": {
    question: "Which bytes does a wallet sign for a message?",
    paths: [
      {
        label: "A text",
        summary: "Put the prefix of EIP-191 before the text, then hash both.",
        demo: {
          api: 'Signature.hashMessage("hello world")',
          moves: [
            ["encode", "hello world", "Bytes", "11"],
            ["pack", ["\\x19Ethereum…", "11", "text"], "Bytes", "Prefixed"],
            ["pack", "keccak256", "Digest", "0xd9eb…7d68"],
          ],
        },
        names: ["Bytes", "Prefix", "Hash"],
        steps: [
          ["Program", "Read the text as its UTF-8 bytes, here 11.", "11 bytes"],
          [
            "Program",
            "Put `\\x19Ethereum Signed Message:\\n` and the number of bytes before them. No transaction starts this way.",
            "EIP-191 prefix",
          ],
          ["Program", "Hash the whole with Keccak-256. The key signs these 32 bytes.", "Digest"],
        ],
      },
    ],
  },
  "reference/signature/recover": {
    question: "How does a signed digest identify a key without a node?",
    paths: [
      {
        label: "Digest",
        summary: "Recover the address that signed the supplied digest.",
        demo: {
          api: "Signature.recover(digest, signature)",
          moves: [
            ["decode", "0x563b…1b", "Key", "parity 0"],
            ["store", "0x5c5c…5c5c", "Digest", "0x5c5c…5c5c"],
            ["pack", ["0x5c5c…5c5c", "0x563b…1b"], "Key", "0x0483…2aa5"],
            ["hash", "0x0483…2aa5", "Address", "0xf39f…2266"],
          ],
        },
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
        summary: "Reuse the signature with a different digest and compare addresses.",
        demo: {
          api: "Signature.recover → changed digest",
          moves: [
            ["store", "0x5d5d…5d5d", "Digest", "0x5d5d…5d5d"],
            ["pack", ["0x5d5d…5d5d", "0x563b…1b"], "Key", "0x04f2…afc5"],
            ["hash", "0x04f2…afc5", "Address", "0xa3cd…9133"],
          ],
        },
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
        summary: "Recover the account from the original sign-in message.",
        demo: {
          api: "Signature.recoverMessage(text, sig)",
          moves: [
            ["decode", "Sign in to…", "UTF-8", "18 bytes"],
            ["hash", ["EIP-191", "18", "0x5369…65"], "Digest", "0x67e4…29d0"],
            ["pack", ["0x67e4…29d0", "0x8d53…1b"], "Signer", "0x0483…2aa5"],
            ["hash", "0x0483…2aa5", "Signer", "0xf39f…2266"],
          ],
        },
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
        summary: "Treat the order hash as raw bytes when rebuilding the message digest.",
        demo: {
          api: "Signature.recoverMessage({ raw }, sig)",
          moves: [
            ["hash", "an order", "Hash", "0x1595…3980"],
            ["decode", "0x1595…3980", "Message", "32 bytes"],
            ["hash", ["EIP-191", "32", "0x1595…3980"], "Hash", "0x5805…b078"],
            ["pack", ["0x5805…b078", "order sig"], "Signer", "0xf39f…2266"],
          ],
        },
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
    question: "How does the signed order lead back to its maker?",
    paths: [
      {
        label: "Original order",
        summary: "Rebuild the domain of the signed order and recover its maker.",
        demo: {
          api: "Signature.recoverTypedData(order, sig)",
          moves: [
            ["hash", ["Exchange v1", "chain 1", "0x5fbd…0aa3"], "Hash", "0x0732…2e29"],
            ["hash", ["maker", "1000000n", "expiry"], "Hash", "0xe049…5404"],
            ["hash", ["0x1901", "0x0732…2e29", "0xe049…5404"], "Digest", "0x988a…041e"],
            ["pack", ["0x988a…041e", "0x2f72…1b"], "Signer", "0xf39f…2266"],
          ],
        },
        names: ["Domain", "Order", "Digest", "Maker"],
        steps: [
          [
            "Program",
            "Hash the Exchange domain for chain `1` and its verifying contract.",
            "Domain separator",
          ],
          ["Program", "Hash the `Order` fields, in the order they are declared.", "Hash Order"],
          [
            "Program",
            "Build the EIP-712 digest from `0x1901` and the two hashes.",
            "EIP-712 digest",
          ],
          [
            "Program",
            "Recover `0xf39f…2266` from the signature, matching `order.message.maker`.",
            "Maker: 0xf39f…2266",
          ],
        ],
      },
      {
        label: "Changed amount",
        summary: "Change the amount of the order and compare the recovered address.",
        demo: {
          api: "Signature.recoverTypedData → 2000000n",
          moves: [
            ["store", "2000000n", "Amount", "2000000n"],
            ["hash", ["0x1901", "0x0732…2e29", "0xeb4c…d7c3"], "Digest", "0xd188…ca16"],
            ["pack", ["0xd188…ca16", "0x2f72…1b"], "Signer", "0x2ef5…8f28"],
          ],
        },
        names: ["Amount", "Digest", "Address"],
        steps: [
          [
            "Program",
            "Change `amount` to `2_000_000n` but keep the original signature.",
            "amount: 2_000_000n",
          ],
          ["Program", "Compute a different order hash and EIP-712 digest.", "Changed digest"],
          [
            "Program",
            "Recover another address without checking it against `maker`.",
            "Different address",
          ],
        ],
      },
    ],
  },
  "reference/signature/to-compact": {
    question: "Where does the 65th byte go?",
    paths: [
      {
        label: "Write",
        summary: "Put the parity in the first bit of `s`, free once `s` is low.",
        demo: {
          api: "Signature.toCompact(signature)",
          moves: [
            ["test", ["s ≤ n / 2", "low s"], "First bit", "0"],
            ["pack", ["yParity 1", "s 0x139c…"], "vs", "0x939c…"],
            ["pack", ["r:32", "vs:32"], "Bytes", "64"],
          ],
        },
        names: ["Check", "Parity", "Write"],
        steps: [
          ["Program", "Keep `s` in the lower half of the order: its first bit is zero.", "Low s"],
          ["Program", "Set that bit when `yParity` is 1: `0x139c…` becomes `0x939c…`.", "Set bit"],
          ["Program", "Write `r`, then this second word: 64 bytes.", "r‖vs"],
        ],
      },
      {
        label: "Read",
        summary: "Take the parity back out of the second word.",
        demo: {
          api: "Signature.fromCompact(compact)",
          moves: [
            ["queue", ["r:32", "vs:32"], "Bytes", "64"],
            ["decode", "vs 0x939c…", "Parity", "1"],
            ["test", ["0 < r < n", "0 < s < n"], "Scalars", "In range"],
          ],
        },
        names: ["Split", "Parity", "Check"],
        steps: [
          ["Program", "Split the 64 bytes into two words of 32.", "Split r‖vs"],
          [
            "Program",
            "Read the first bit of the second as `yParity`, the rest as `s`.",
            "yParity: 1",
          ],
          ["Program", "Check that both numbers are in the range of the curve.", "Check scalars"],
        ],
      },
    ],
  },
  "reference/signature/unwrap": {
    question: "How does a contract take the signature of a wallet that is not there yet?",
    paths: [
      {
        label: "Take apart",
        summary: "Split the bytes into the call that deploys the wallet and its signature.",
        demo: {
          api: "Signature.unwrap(signed)",
          moves: [
            ["test", ["…6492 6492", "6492 × 16"], "Last 32 bytes", "ERC-6492"],
            ["decode", "(address, bytes, bytes)", "Factory", "0xba5e…5842"],
            ["store", "0x2f72…1b", "Signature", "Ready"],
          ],
        },
        names: ["Ending", "Parts", "Inside"],
        steps: [
          ["Program", "Compare the last 32 bytes with `6492` written 16 times.", "ERC-6492"],
          [
            "Program",
            "Read the rest as the factory, the call to make on it, and a signature.",
            "factory, factoryData",
          ],
          [
            "Program",
            "Give the signature inside to the contract, once the wallet is deployed.",
            "signature",
          ],
        ],
      },
      {
        label: "Any other",
        summary: "Give back a signature that says no deployment.",
        demo: {
          api: "Signature.unwrap(signature)",
          moves: [
            ["test", ["…0d1b", "6492 × 16"], "Last 32 bytes", "Other", true],
            ["store", "0x563b…0d1b", "Signature", "Unchanged"],
          ],
        },
        names: ["Ending", "Whole"],
        steps: [
          ["Program", "The last 32 bytes are of the signature itself.", "No factory"],
          ["Program", "Give the signature back as it is.", "signature"],
        ],
      },
    ],
  },
  "reference/signature/from-der": {
    question: "How do 71 bytes of a KMS become 64?",
    paths: [
      {
        label: "Read",
        summary: "Read two integers of any length, and write each as 32 bytes.",
        demo: {
          api: "Signature.fromDer(der)",
          moves: [
            ["decode", "30 45 02 21 00…", "DER", "r:33 s:32"],
            ["test", ["0 < r < n", "0 < s < n"], "Scalars", "In range"],
            ["pack", ["r:32", "s:32"], "Bytes", "64"],
          ],
        },
        names: ["Split", "Check", "Write"],
        steps: [
          [
            "Program",
            "Read `r` and `s`: a number with its first bit set has a zero in front.",
            "r, s",
          ],
          [
            "Program",
            "Check that both are above zero and below the order of the curve.",
            "In range",
          ],
          ["Program", "Write each as 32 bytes: what `Signer.fromSign` takes.", "r‖s"],
        ],
      },
    ],
  },
  "reference/signature/verify": {
    question: "When does verifying a signed digest need a node?",
    paths: [
      {
        label: "Matching key",
        summary: "Verify a matching key locally without a node request.",
        demo: {
          api: "Signature.verify({ address, … })",
          moves: [
            ["pack", ["0x5c5c…5c5c", "parity 0"], "Recovered", "0xf39f…2266"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Match", "Yes"],
            ["store", "Yes", "Verified", "true"],
          ],
        },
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
        summary: "Ask a deployed contract to validate the signature.",
        demo: {
          api: "Signature.verify → ERC-1271",
          moves: [
            ["test", ["key A", "contract B"], "Key", "Mismatch", true],
            ["pack", ["address", "digest", "signature"], "Validator", "Ready"],
            ["Node", "validator", "Validator", "ERC-1271"],
            ["execute", "ERC-1271", "Magic", "0x1626ba7e"],
            ["decode", "0x01", "Validator", "true"],
          ],
        },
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
        summary: "Simulate deployment to check a wrapped signature for a future account.",
        demo: {
          api: "Signature.verify → ERC-6492",
          moves: [
            ["pack", ["factory", "calldata", "signature"], "Wrapper", "ERC-6492"],
            ["Node", "eth_getCode", "Wallet", "No code"],
            ["Node", "validator", "Wallet", "Simulated"],
            ["execute", "factory call", "Wallet", "Trial only"],
            ["execute", "ERC-1271", "Wallet", "0x1626ba7e"],
            ["decode", "0x01", "Verified", "true"],
          ],
        },
        names: ["Wrapper", "Look", "Unwrap", "Simulate", "Verify", "Result"],
        steps: [
          [
            "Program",
            "Read at the end of the signature that it says how to deploy its account.",
            "ERC-6492 wrapper",
          ],
          [
            "Node",
            "Find no code at the address. A deployed account would be asked as it is.",
            "eth_getCode",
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
        summary: "Verify the sign-in message against its claimed address.",
        demo: {
          api: "Signature.verifyMessage → sign-in",
          moves: [
            ["test", ["0xf39f…2266", "20 bytes"], "Claim", "0xf39f…2266"],
            ["hash", ["EIP-191", "18 bytes"], "Digest", "0x67e4…29d0"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Match", "Yes"],
            ["store", "Yes", "Match", "true"],
          ],
        },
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
        summary: "Ask a multisig contract to validate the approved message.",
        demo: {
          api: "Signature.verifyMessage → treasury",
          moves: [
            ["hash", "approved", "Digest", "0x1152…8129"],
            ["Node", "validator", "Call", "ERC-1271"],
            ["execute", "0x1152…8129", "Call", "0x1626ba7e"],
            ["decode", "0x01", "Verified", "true"],
          ],
        },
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
        summary: "Distinguish a failed node request from an invalid signature.",
        demo: {
          api: "Signature.verifyMessage → no reply",
          moves: [
            ["test", ["key A", "contract B"], "Match", "No", true],
            ["Node", "validator", "Reply", "Timeout", true],
            ["store", "Timeout", "Verified", "No verdict", true],
          ],
        },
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
    question: "Does the signature still cover this version of the order?",
    paths: [
      {
        label: "Original order",
        summary: "Verify the order locally against its maker.",
        demo: {
          api: "Signature.verifyTypedData → 1000000n",
          moves: [
            ["hash", ["0x1901", "0x0732…2e29", "0xe049…5404"], "Digest", "0x988a…041e"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Maker", "Match"],
            ["store", "Match", "Verified", "true"],
          ],
        },
        names: ["Digest", "Compare", "Result"],
        steps: [
          ["Program", "Hash the Exchange domain and the `Order` under EIP-712.", "Hash order"],
          ["Program", "Recover the signing address and compare it with `MAKER`.", "Compare MAKER"],
          ["Program", "Return `true` locally, without reading a contract.", "Verified: true"],
        ],
      },
      {
        label: "Changed amount",
        summary: "Change the amount and follow the failed check through the validator.",
        demo: {
          api: "Signature.verifyTypedData → 2000000n",
          moves: [
            ["hash", ["0x1901", "0x0732…2e29", "0xeb4c…d7c3"], "Digest", "0xd188…ca16"],
            ["test", ["0x2ef5…8f28", "0xf39f…2266"], "Maker", "Mismatch", true],
            ["Node", "validator", "Verified", "0x00"],
            ["decode", "0x00", "Verified", "false", true],
          ],
        },
        names: ["Amount", "Mismatch", "Call", "Result"],
        steps: [
          ["Program", "Recompute the digest of the order with `2_000_000n`.", "amount: 2_000_000n"],
          [
            "Program",
            "Check the original signature: it no longer recovers `MAKER`.",
            "Maker mismatch",
          ],
          [
            "Node",
            "Run one validator `eth_call` in case the account is a contract.",
            "Validator eth_call",
          ],
          [
            "Program",
            "Return `false` for this key’s signature over the first order.",
            "Verified: false",
          ],
        ],
      },
      {
        label: "Missing field",
        summary: "Reject an incomplete order before hashing it.",
        demo: {
          api: "Signature.verifyTypedData → no expiry",
          moves: [
            ["test", ["expiry", "missing"], "Order", "Invalid", true],
            ["store", "Invalid", "Digest", "None", true],
            ["decode", "No digest", "Verified", "false", true],
          ],
        },
        names: ["Check", "Digest", "Result"],
        steps: [
          [
            "Program",
            "Read `expiry` in the `Order` type but not in the message.",
            "Missing expiry",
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
        summary: "Approve account access and open a session on the wallet’s chain.",
        demo: {
          api: "Connection.connect(wallet)",
          moves: [
            ["select", ["MetaMask", "Rabby"], "Wallet", "MetaMask"],
            ["Wallet", "accounts?", "Account", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["pack", ["account A", "chain 1"], "Wallet", "Connected"],
          ],
        },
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
            "Listen for wallet events and return `Connected` with accounts and chain.",
            "State: Connected",
          ],
        ],
      },
      {
        label: "Refused",
        summary: "Reject the prompt and check which state the app restores.",
        demo: {
          api: "Connection.connect → SignerRejected",
          moves: [
            ["store", "MetaMask", "State", "Connecting"],
            ["Wallet", "accounts?", "Reply", "4001", true],
            ["decode", "4001", "State", "Disconnected"],
            ["store", "Disconnected", "Prompts", "1 total"],
          ],
        },
        names: ["Prompt", "Refuse", "Reject", "State"],
        steps: [
          [
            "Program",
            "Show `Connecting` for the chosen wallet while its prompt is open.",
            "State: Connecting",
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
        summary: "See what the app can do when no wallets have announced themselves.",
        demo: {
          api: "Wallets.get → Connection.get",
          moves: [
            ["store", "startup", "State", "Disconnected"],
            ["decode", "Wallets.get", "Wallets", "[]"],
            ["store", "[]", "Requests", "0"],
          ],
        },
        names: ["State", "Wallets", "Result"],
        steps: [
          [
            "Program",
            "Start the connection layer in its default `Disconnected` state.",
            "State: Disconnected",
          ],
          ["Service", "Return an empty list from `Wallets.get`.", "Wallets.get → []"],
          [
            "Program",
            "Read `Disconnected` from `Connection.get` without a wallet request.",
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
        summary: "Choose a provider and approve its account request.",
        demo: {
          api: "Connection.connect(wallet)",
          moves: [
            ["store", "io.metamask", "Session", "Connecting"],
            ["Wallet", "accounts?", "Address", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Chain", "1"],
            ["store", "wallet A", "Session", "Connected"],
            ["decode", "0xf39f…2266", "Address", "0xf39F…2266"],
          ],
        },
        names: ["Provider", "Accounts", "Chain", "Session", "Address"],
        steps: [
          ["Program", "Set `Connecting` and get the selected wallet’s provider.", "Get provider"],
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
        summary: "Restore the saved session with a silent account check.",
        demo: {
          api: "Connection.reconnect",
          moves: [
            ["select", ["io.metamask", "io.rabby"], "Wallet", "io.metamask"],
            ["Wallet", "eth_accounts", "Account", "0x7099…79c8"],
            ["Wallet", "eth_chainId", "Chain", "8453"],
            ["pack", ["account B", "8453"], "Wallet", "Connected"],
          ],
        },
        names: ["Restore", "Accounts", "Chain", "Confirm"],
        steps: [
          [
            "Program",
            "Start in `Reconnecting` and find the remembered wallet by ID.",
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
            "Use those answers instead of the stored values and return `Connected`.",
            "Session confirmed",
          ],
        ],
      },
      {
        label: "Inside a wallet",
        summary: "Connect the wallet the page runs inside, as the page opens.",
        demo: {
          api: "Connection.reconnect → host",
          moves: [
            ["select", ["host", "last wallet"], "Wallet", "host"],
            ["Wallet", "eth_accounts", "Accounts", "[]"],
            ["Wallet", "accounts?", "Accounts", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Chain", "0x1"],
          ],
        },
        names: ["Find", "Ask", "Prompt", "Connect"],
        steps: [
          ["Program", "Find the wallet with `host: true` and set `Connecting`.", "Find host"],
          [
            "Wallet",
            "Answer `eth_accounts` with `[]`: this page is new to the wallet.",
            "eth_accounts → []",
          ],
          [
            "Wallet",
            "Prompt with `eth_requestAccounts`, and the user approves.",
            "eth_requestAccounts",
          ],
          ["Wallet", "Answer `eth_chainId`. The state is `Connected`.", "Connected"],
        ],
      },
      {
        label: "Access revoked",
        summary: "Outside a wallet, try to reconnect after the user revoked account access.",
        demo: {
          api: "Connection.reconnect → access revoked",
          moves: [
            ["store", "io.metamask", "Wallet", "io.metamask"],
            ["Wallet", "eth_accounts", "Accounts", "[]"],
            ["decode", "[]", "State", "Disconnected"],
          ],
        },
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
            "Return `Disconnected` without asking for the chain or prompting again.",
            "State: Disconnected",
          ],
        ],
      },
      {
        label: "Disconnect",
        summary: "Close the session, and leave the permissions of an installed wallet unchanged.",
        demo: {
          api: "Connection.disconnect",
          moves: [
            ["store", "cancel prompt", "Prompt", "Closed"],
            ["store", "remove hooks", "State", "Disconnected"],
            ["test", ["before A", "after A"], "Permission", "Retained"],
          ],
        },
        names: ["Cancel", "Close", "Access"],
        steps: [
          ["Program", "Stop waiting for any open connection prompt.", "Cancel prompt"],
          [
            "Service",
            "Set `Disconnected`, with the wallet as `left`, and remove the listeners.",
            "Close session",
          ],
          [
            "Program",
            "Send an installed wallet no request. It keeps the permission it gave.",
            "Access unchanged",
          ],
        ],
      },
    ],
  },
  "reference/connection/page": {
    question: "What do the wallets of a page do as it opens?",
    paths: [
      {
        label: "Remembered",
        summary: "Read which wallet the last visit left, and ask it again.",
        demo: {
          api: "Connection.page({ wallets })",
          moves: [
            ["decode", "%7B%22v…", "Cookie", "0xf39f…2266"],
            ["Wallet", "eth_accounts", "Account", "0xf39f…2266"],
            ["store", "0xf39f…2266", "State", "Connected"],
          ],
        },
        names: ["Read", "Ask", "Connect"],
        steps: [
          ["Program", "Read which wallet the cookie remembers.", "Read cookie"],
          ["Wallet", "Answer `eth_accounts` without a prompt.", "eth_accounts"],
          [
            "Program",
            "Become `Connected`: what the page signs goes to this wallet.",
            "Signer.connected",
          ],
        ],
      },
      {
        label: "remember: false",
        summary: "Read no cookie, and ask no wallet before a click.",
        demo: {
          api: "Connection.page({ wallets, remember: false })",
          moves: [
            ["store", "MetaMask, Rabby", "Wallets", "2"],
            ["store", "{}", "State", "Disconnected"],
          ],
        },
        names: ["List", "Start"],
        steps: [
          ["Program", "Build the `wallets`: the browser lists what is installed.", "Wallets"],
          ["Program", "Start as `Disconnected`, and wait for a click.", "Connection.layer()"],
        ],
      },
    ],
  },
  "reference/connection/remembered": {
    question: "How does a page find its wallet again?",
    paths: [
      {
        label: "Next visit",
        summary: "Start from the cookie, then have the wallet confirm it.",
        demo: {
          api: "Connection.remembered()",
          moves: [
            ["decode", "%7B%22v…", "Cookie", "0xf39f…2266"],
            ["store", "0xf39f…2266", "State", "Reconnecting"],
            ["Wallet", "eth_accounts", "Account", "0x7099…79c8"],
            ["store", "0x7099…79c8", "State", "Connected"],
            ["store", "connection=…", "Cookie", "Saved"],
          ],
        },
        names: ["Read", "Start", "Ask", "Connect", "Write"],
        steps: [
          ["Program", "Read `document.cookie` with `Connection.fromCookie`.", "Read cookie"],
          [
            "Program",
            "Start as `Reconnecting`, with the account of the last visit.",
            "State: Reconnecting",
          ],
          [
            "Wallet",
            "Answer `eth_accounts` without a prompt: the user is on another account now.",
            "eth_accounts",
          ],
          ["Program", "Become `Connected`, with what the wallet says now.", "State: Connected"],
          [
            "Program",
            "Write the new state with `Connection.toCookie`, for the visit after.",
            "document.cookie",
          ],
        ],
      },
      {
        label: "On a server",
        summary: "With no document, it is `Connection.layer()`.",
        demo: {
          api: "Connection.remembered() → no document",
          moves: [
            ["test", ["document", "undefined"], "Page", "None"],
            ["store", "{}", "State", "Disconnected"],
          ],
        },
        names: ["Look", "Start"],
        steps: [
          ["Program", "Find no `document`: a server imports the same file.", "No document"],
          [
            "Program",
            "Start as `Disconnected`. No cookie is read or written, and no wallet is asked.",
            "Connection.layer()",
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
        summary: "Serialize the current connection for the next page load.",
        demo: {
          api: "Connection.toCookie(state)",
          moves: [
            ["pack", ["io.metamask", "account A", "chain 1"], "JSON", '{"v":1,…}'],
            ["decode", '{"v":1,…}', "Cookie", "%7B%22v…"],
            ["pack", ["Path=/", "Max-Age", "SameSite=Lax"], "Flags", "3"],
            ["store", "connection=…", "Cookie", "Saved"],
          ],
        },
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
            "Append `Path=/`, `Max-Age=31536000` and `SameSite=Lax` by default, and `Secure` on `https:`.",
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
        summary: "Restore a saved address while waiting for the wallet to confirm it.",
        demo: {
          api: "Connection.fromCookie(cookies)",
          moves: [
            ["select", ["theme", "connection"], "Key", "connection"],
            ["decode", "%7B%22v…", "Value", '{"v":1,…}'],
            ["pack", ["wallet A", "chain 1"], "State", "Reconnecting"],
            ["store", "account A", "Value", "0xf39f…2266"],
          ],
        },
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
            "Return `Reconnecting` with the wallet ID, accounts and chain.",
            "State: Reconnecting",
          ],
          ["Program", "Use the address for display, not as proof of identity.", "Display address"],
        ],
      },
      {
        label: "Cut short",
        summary: "Read an incomplete cookie and fall back to a disconnected state.",
        demo: {
          api: "Connection.fromCookie → truncated",
          moves: [
            ["select", ["theme", "connection"], "Key", "connection"],
            ["test", ["%7B%22v%2", "%2 incomplete"], "Check", "Bad escape", true],
            ["store", "Bad escape", "State", "Disconnected"],
          ],
        },
        names: ["Read", "Decode", "Close"],
        steps: [
          ["Program", "Find `connection=%7B%22v%2` among the cookies.", "Truncated cookie"],
          ["Program", "Reject the incomplete percent escape at the end.", "Incomplete escape"],
          [
            "Program",
            "Return `Disconnected` without throwing or contacting the wallet.",
            "State: Disconnected",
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
        summary: "Validate saved addresses before showing a reconnecting session.",
        demo: {
          api: "Connection.toJson → fromJson",
          moves: [
            ["pack", ["io.metamask", "account A", "chain 1"], "Wallet", "io.metamask"],
            ["decode", "0xf39f…2266", "Address", "0xf39F…2266"],
            ["decode", "0xf39F…2266", "Address", "0xf39f…2266"],
            ["store", "io.metamask", "State", "Reconnecting"],
          ],
        },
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
            "Return `Reconnecting`: the wallet has not confirmed the accounts yet.",
            "State: Reconnecting",
          ],
        ],
      },
      {
        label: "Disconnected",
        summary: "Store the minimal JSON value for a disconnected account.",
        demo: {
          api: "Connection.changes → Connection.toJson",
          moves: [
            ["store", "disconnect", "State", "Disconnected"],
            ["pack", "v = 1", "JSON", '{"v":1}'],
            ["decode", '{"v":1}', "Wallet", "None"],
          ],
        },
        names: ["Watch", "Encode", "Close"],
        steps: [
          [
            "Program",
            "Read the `Disconnected` state from `Connection.changes`.",
            "Connection.changes",
          ],
          ["Program", 'Replace the old stored connection with `{"v":1}`.', '{"v":1}'],
          [
            "Program",
            "Read it back as `Disconnected`, with no wallet to reconnect.",
            "State: Disconnected",
          ],
        ],
      },
      {
        label: "Bad address",
        summary: "Discard saved state that contains an invalid address.",
        demo: {
          api: "Connection.fromJson → bad address",
          moves: [
            ["decode", "accounts[1]", "Address", "0x1234"],
            ["test", ["2 bytes", "20 needed"], "Check", "Invalid", true],
            ["store", "No accounts", "State", "Disconnected"],
          ],
        },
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
            "Return `Disconnected` rather than a partial list or an error.",
            "State: Disconnected",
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
        summary: "Confirm the initial account and follow provider events until cleanup.",
        demo: {
          api: "Connection.layer({ initial })",
          moves: [
            ["decode", "cookie", "Initial", "Account A"],
            ["store", "account A", "State", "Reconnecting"],
            ["Wallet", "A · chain?", "State", "Connected"],
            ["queue", ["user", "net", "off"], "Listeners", "3"],
            ["store", "close scope", "Listeners", "0"],
          ],
        },
        names: ["Start", "Restore", "Confirm", "Listen", "Cleanup"],
        steps: [
          [
            "Program",
            "Build the layer once with a stored connection as `initial`.",
            "Connection.layer",
          ],
          [
            "Service",
            "Start in `Reconnecting` without asking the wallet anything.",
            "State: Reconnecting",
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
        summary: "See how the connection settles when the wallet fails to respond in time.",
        demo: {
          api: "Connection.reconnect → timeout",
          moves: [
            ["wait", "2s limit", "Provider", "Waiting"],
            ["announce", "at 1.9s", "Provider", "MetaMask"],
            ["wait", "2s limit", "Session", "Timeout", true],
            ["store", "Timeout", "State", "Disconnected"],
          ],
        },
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
            "Set `Disconnected` if the wallet misses that second deadline.",
            "State: Disconnected",
          ],
        ],
      },
      {
        label: "Server",
        summary: "Render the saved address on the server without a browser provider.",
        demo: {
          api: "Connection.layer → Wallets.of([])",
          moves: [
            ["decode", "cookie", "Account", "0xf39f…2266"],
            ["store", "[]", "State", "Reconnecting"],
            ["store", "0xf39f…2266", "Sessions", "0"],
          ],
        },
        names: ["Cookie", "Wallets", "Render"],
        steps: [
          ["Program", "Read a saved account from the request cookie as `initial`.", "Read cookie"],
          [
            "Service",
            "Expose `Reconnecting` over the fixed list `Wallets.of([])`.",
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
        summary: "Refresh the displayed address when the wallet selects another account.",
        demo: {
          api: "Connection.changes → accountsChanged",
          moves: [
            ["announce", "new account", "Account", "0x7099…79c8"],
            ["store", "account B", "State", "Connected"],
            ["decode", "accounts[0]", "Header", "0x7099…79c8"],
          ],
        },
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
        summary: "Return to the picker when the wallet stops exposing accounts.",
        demo: {
          api: "Connection.changes → empty accounts",
          moves: [
            ["announce", "revoked", "Accounts", "[]"],
            ["store", "[]", "State", "Disconnected"],
            ["store", "no account", "Header", "Connect"],
          ],
        },
        names: ["Empty", "Close", "Prompt"],
        steps: [
          [
            "Wallet",
            "Emit `accountsChanged([])` when the last account is removed.",
            "accountsChanged([])",
          ],
          [
            "Service",
            "Set `Disconnected` and remove the listeners without `eth_accounts`.",
            "State: Disconnected",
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
        summary: "Check account access again after a provider disconnect event.",
        demo: {
          api: "Connection.changes → disconnect",
          moves: [
            ["announce", "offline", "Event", "disconnect"],
            ["Wallet", "eth_accounts", "Accounts", "[A]"],
            ["decode", "accounts[0]", "Accounts", "0xf39f…2266"],
            ["store", "account A", "State", "Connected"],
          ],
        },
        names: ["Event", "Check", "Accounts", "Session"],
        steps: [
          ["Wallet", "Emit `disconnect` after losing the network.", "disconnect"],
          ["Service", "Check once with `eth_accounts` before ending the session.", "eth_accounts"],
          ["Wallet", "Return a nonempty list of accounts.", "Accounts retained"],
          [
            "Service",
            "Keep the state `Connected` with the accounts just returned.",
            "Stay connected",
          ],
        ],
      },
      {
        label: "New chain",
        summary: "Update the displayed chain when the wallet switches networks.",
        demo: {
          api: "Connection.changes → chainChanged",
          moves: [
            ["announce", "chainChanged", "Wallet", "0x2105"],
            ["decode", "0x2105", "Wallet", "8453"],
            ["store", "Base", "App RPC", "Mainnet"],
          ],
        },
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
  "reference/connection/waiting": {
    question: "What does the page know while the wallet asks its person?",
    paths: [
      {
        label: "A payment",
        summary: "Say that a payment waits, then that nothing does.",
        demo: {
          api: "Connection.waiting",
          moves: [
            ["store", "payment", "Waiting", "Send"],
            ["Wallet", "eth_sendTransaction", "Reply", "0x9b…c7"],
            ["store", "answered", "Waiting", "None"],
          ],
        },
        names: ["Asked", "Approve", "Answered"],
        steps: [
          ["Program", "Give a request `for` a payment as the wallet is asked.", 'for: "Send"'],
          ["Wallet", "Return the hash once the person approves.", "eth_sendTransaction"],
          ["Program", "Give none: nothing waits for the person.", "Option.none()"],
        ],
      },
      {
        label: "Another chain",
        summary: "Show the change of chain first, then the payment.",
        demo: {
          api: "Connection.waiting",
          moves: [
            ["store", "Base first", "Waiting", "Switch"],
            ["Wallet", "switch 0x2105", "Wallet", "8453"],
            ["store", "payment", "Waiting", "Send"],
            ["Wallet", "eth_sendTransaction", "Reply", "0x9b…c7"],
          ],
        },
        names: ["Switch", "Confirm", "Payment", "Approve"],
        steps: [
          ["Program", "Give the switch that the payment needs.", 'for: "Switch"'],
          ["Wallet", "Go to Base once the person confirms.", "eth_chainId → 8453"],
          ["Program", "Give the payment, a request with an `id` of its own.", 'for: "Send"'],
          ["Wallet", "Return the hash once the person approves.", "eth_sendTransaction"],
        ],
      },
      {
        label: "Refused popup",
        summary: "Draw the button that opens what the browser refused.",
        demo: {
          api: "Connection.waiting",
          moves: [
            ["Wallet", "popup", "Popup", "Refused", true],
            ["store", "blocked", "Shows", "Window"],
            ["Wallet", "open in a click", "Popup", "Open"],
            ["store", "opened", "Shows", "None"],
          ],
        },
        names: ["Refused", "Button", "Click", "Opened"],
        steps: [
          ["Wallet", "Need a popup that the browser refuses outside a click.", "Popup refused"],
          ["Program", "Give the request with a `Window` to open in `shows`.", "shows: Window"],
          ["Wallet", "Open the popup in the click on your button.", "Run open"],
          ["Program", "Give the request again, with nothing left to show.", "shows: none"],
        ],
      },
    ],
  },
  "reference/connection/switch-chain": {
    question: "What happens when the wallet is asked to switch to Base?",
    paths: [
      {
        label: "Known chain",
        summary: "Switch to Base and verify the wallet’s reported chain ID.",
        demo: {
          api: "Connection.switchChain(8453)",
          moves: [
            ["Wallet", "switch 0x2105", "Request", "Accepted"],
            ["Wallet", "eth_chainId", "Wallet", "8453"],
            ["store", "8453", "State", "Base"],
          ],
        },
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
        summary: "Add Base to the wallet and retry the switch.",
        demo: {
          api: "Connection.switchChain(base)",
          moves: [
            ["Wallet", "switch 0x2105", "Reply", "4902", true],
            ["pack", ["rpc URL", "8453"], "Chain", "Base"],
            ["Wallet", "add Base", "Reply", "Added"],
            ["Wallet", "switch 0x2105", "Reply", "Accepted"],
            ["Wallet", "eth_chainId", "Wallet", "8453"],
          ],
        },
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
        summary: "See why a chain ID alone cannot supply missing network settings.",
        demo: {
          api: "Connection.switchChain(8453)",
          moves: [
            ["store", "ID only", "Target", "8453"],
            ["Wallet", "switch 0x2105", "Reply", "4902", true],
            ["decode", "4902", "Error", "UnknownChain", true],
          ],
        },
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
        summary: "Catch a wallet that accepts the switch but stays on Ethereum.",
        demo: {
          api: "Connection.switchChain(base)",
          moves: [
            ["Wallet", "switch 0x2105", "Request", "Accepted"],
            ["Wallet", "eth_chainId", "Wallet", "1"],
            ["store", "1", "State", "Mainnet"],
            ["test", ["1", "8453"], "Request", "Mismatch", true],
          ],
        },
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
  "reference/eip1193/make": {
    question: "What does an app get from a wallet you wrote?",
    paths: [
      {
        label: "An answer",
        summary: "Give the accounts, as any wallet does.",
        demo: {
          api: "Eip1193.make(answer)",
          moves: [
            ["Wallet", "eth_accounts", "Answer", '["0xf39F…"]'],
            ["decode", '["0xf39F…"]', "Accounts", "1 account"],
          ],
        },
        names: ["Answer", "Read"],
        steps: [
          ["Wallet", "Run your effect, and give what it succeeds with.", "eth_accounts"],
          ["Program", "The app reads the accounts.", "accounts"],
        ],
      },
      {
        label: "A refusal",
        summary: "Fail with a code, and the app knows why.",
        demo: {
          api: "Eip1193.make(answer)",
          moves: [
            ["Wallet", "wallet_watchAsset", "Error", "4200", true],
            ["decode", "4200", "Reason", "Unsupported", true],
          ],
        },
        names: ["Refuse", "Read"],
        steps: [
          ["Wallet", "Your effect fails with `{ code: 4200, message }`.", "code: 4200"],
          ["Program", "The app reads an `RpcError`: `UnsupportedMethod`.", "UnsupportedMethod"],
        ],
      },
      {
        label: "Closed",
        summary: "Refuse everything once the scope is closed.",
        demo: {
          api: "Scope.close",
          moves: [
            ["store", "scope", "Wallet", "Closed"],
            ["Wallet", "eth_accounts", "Error", "4900", true],
          ],
        },
        names: ["Close", "Refuse"],
        steps: [
          ["Program", "The layer that made the wallet is closed.", "Scope closed"],
          ["Wallet", "Refuse with `4900`, and run no effect.", "code: 4900"],
        ],
      },
    ],
  },
  "reference/connection/watch-asset": {
    question: "What happens when the wallet is asked to show USDC?",
    paths: [
      {
        label: "Added",
        summary: "The wallet takes the request, and the program gets no value.",
        demo: {
          api: "Connection.watchAsset(usdc)",
          moves: [
            ["pack", ["USDC", "6"], "Token", "ERC20"],
            ["Wallet", "wallet_watchAsset", "Reply", "true"],
          ],
        },
        names: ["Token", "Prompt"],
        steps: [
          ["Program", "Name the token by its contract, symbol and decimals.", "ERC20, USDC, 6"],
          ["Wallet", "Show the token once the person adds it.", "wallet_watchAsset"],
        ],
      },
      {
        label: "Refused",
        summary: "The person closes the prompt, which is a failure to handle.",
        demo: {
          api: "Connection.watchAsset(usdc)",
          moves: [
            ["Wallet", "wallet_watchAsset", "Reply", "4001", true],
            ["decode", "4001", "Error", "Rejected", true],
          ],
        },
        names: ["Prompt", "Error"],
        steps: [
          ["Wallet", "Answer `4001`: the person said no.", "Reply 4001"],
          ["Program", "Fail with `SignerRejected`. Nothing else changed.", "SignerRejected"],
        ],
      },
      {
        label: "No answer",
        summary: "Rabby adds the token and answers nothing, which counts as a yes.",
        demo: {
          api: "Connection.watchAsset(usdc)",
          moves: [
            ["Wallet", "wallet_watchAsset", "Reply", "undefined"],
            ["test", ["undefined", "false"], "Token", "Added"],
          ],
        },
        names: ["Prompt", "Check"],
        steps: [
          ["Wallet", "Add the token and answer with nothing.", "Reply undefined"],
          ["Program", "Succeed: only a `false` or an error is a no.", "Not a refusal"],
        ],
      },
    ],
  },
  "reference/siwe": {
    question: "Who does what in a sign-in?",
    paths: [
      {
        label: "Sign in",
        summary: "A server gives a nonce, a wallet signs it, and the server takes it back.",
        demo: {
          api: "Siwe.nonce → Siwe.signIn → Siwe.verify",
          app: "Browser",
          moves: [
            ["Server", "a nonce?", "Nonce", "9f2c…d354"],
            ["Wallet", "message", "Signature", "0x4b1d…1c"],
            ["Server", "signed", "Account", "0xf39f…2266"],
          ],
        },
        names: ["Nonce", "Sign", "Check"],
        steps: [
          ["Service", "The server makes a nonce and keeps it.", "Siwe.nonce"],
          ["Wallet", "The user reads the message in the wallet and signs it.", "personal_sign"],
          [
            "Service",
            "The server checks the message and who signed it, and takes the nonce.",
            "Siwe.verify",
          ],
        ],
      },
      {
        label: "Sent twice",
        summary: "The same message comes back a second time.",
        demo: {
          api: "Siwe.verify → the same message",
          app: "Server",
          moves: [
            ["test", ["example.com", "example.com"], "Rules", "Passed"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Account", "0xf39f…2266"],
            ["store", "9f2c…d354", "Nonce", "Gone", true],
          ],
        },
        names: ["Rules", "Account", "Nonce"],
        steps: [
          ["Program", "The message is still for this site.", "Domain match"],
          ["Program", "The signature is still the one of the account.", "Address match"],
          [
            "Service",
            "The nonce was taken the first time: `SiweRefused`, with the reason `Nonce`.",
            "SiweRefused",
          ],
        ],
      },
    ],
  },
  "reference/siwe/make": {
    question: "What becomes of the fields?",
    paths: [
      {
        label: "A message",
        summary: "Five fields make the text a wallet shows.",
        demo: {
          api: "Siwe.make(fields)",
          moves: [
            ["store", "Clock", "Issued At", "12:00:00Z"],
            ["pack", ["domain", "address", "nonce"], "Text", "9 lines"],
            ["decode", "9 lines", "Message", "Same fields"],
          ],
        },
        names: ["Time", "Write", "Read"],
        steps: [
          ["Program", "Take the time of the `Clock`, as `issuedAt` is left out.", "Clock"],
          ["Program", "Write one line per field, the address with its checksum.", "Write the text"],
          ["Program", "Read the text back by the grammar, and give both.", "Read it back"],
        ],
      },
      {
        label: "A bad field",
        summary: "A statement with a line break would forge a line of the message.",
        demo: {
          api: 'Siwe.make({ statement: "Hi\\nURI: …" })',
          moves: [
            ["store", "Clock", "Issued At", "12:00:00Z"],
            ["test", ["Hi ⏎ URI: …", "one line"], "Statement", "Refused", true],
          ],
        },
        names: ["Time", "Refuse"],
        steps: [
          ["Program", "Take the time of the `Clock`.", "Clock"],
          [
            "Program",
            'Fail with `SiweMalformed`, whose `field` is `"statement"`. No prompt was opened.',
            "SiweMalformed",
          ],
        ],
      },
    ],
  },
  "reference/siwe/parse": {
    question: "Is this text a sign-in message?",
    paths: [
      {
        label: "A message",
        summary: "Every line is the one the grammar expects.",
        demo: {
          api: "Siwe.parse(text)",
          moves: [
            ["decode", "line 1", "Domain", "app.example.com"],
            ["decode", "line 2", "Address", "0xf39f…2266"],
            ["decode", "Chain ID: 1", "Chain", "1"],
          ],
        },
        names: ["Domain", "Address", "Fields"],
        steps: [
          ["Program", "Read the domain, before `wants you to sign in`.", "First line"],
          ["Program", "Read the address, and check its checksum when it has one.", "Second line"],
          ["Program", "Read the fields in their order, up to the end of the text.", "Tagged lines"],
        ],
      },
      {
        label: "A changed line",
        summary: "Two fields have changed places.",
        demo: {
          api: "Siwe.parse(text)",
          moves: [
            ["decode", "line 1", "Domain", "app.example.com"],
            ["decode", "line 2", "Address", "0xf39f…2266"],
            ["test", ["Nonce: …", "Chain ID: …"], "Line", "Refused", true],
          ],
        },
        names: ["Domain", "Address", "Refuse"],
        steps: [
          ["Program", "Read the domain.", "First line"],
          ["Program", "Read the address.", "Second line"],
          [
            "Program",
            "The line is not the one that is expected: fail with `SiweMalformed`.",
            "SiweMalformed",
          ],
        ],
      },
    ],
  },
  "reference/siwe/sign-in": {
    question: "When does the user see a prompt?",
    paths: [
      {
        label: "Sign",
        summary: "The connected wallet shows the message, and the user signs it.",
        demo: {
          api: "Siwe.signIn(fields)",
          moves: [
            ["select", ["0xf39f…2266", "0x7099…79c8"], "Address", "0xf39f…2266"],
            ["pack", ["domain", "address", "nonce"], "Message", "9 lines"],
            ["Wallet", "9 lines", "Signature", "0x4b1d…1c"],
          ],
        },
        names: ["Account", "Message", "Sign"],
        steps: [
          ["Signer", "Take the first account of the signer.", "First account"],
          ["Program", "Write the message, with that account.", "Siwe.make"],
          ["Wallet", "Show the text, and sign it when the user agrees.", "personal_sign"],
        ],
      },
      {
        label: "A bad field",
        summary: "A domain with a scheme stops before the wallet.",
        demo: {
          api: 'Siwe.signIn({ domain: "https://…" })',
          moves: [
            ["select", ["0xf39f…2266", "0x7099…79c8"], "Address", "0xf39f…2266"],
            ["test", ["https://…", "a host"], "Domain", "Refused", true],
          ],
        },
        names: ["Account", "Refuse"],
        steps: [
          ["Signer", "Take the first account of the signer.", "First account"],
          ["Program", "Fail with `SiweMalformed`: the wallet was not asked.", "SiweMalformed"],
        ],
      },
      {
        label: "Refused",
        summary: "The user closes the prompt.",
        demo: {
          api: "Siwe.signIn(fields)",
          moves: [
            ["pack", ["domain", "address", "nonce"], "Message", "9 lines"],
            ["Wallet", "9 lines", "Signature", "4001", true],
          ],
        },
        names: ["Message", "Refuse"],
        steps: [
          ["Program", "Write the message.", "Siwe.make"],
          [
            "Wallet",
            "The user says no: fail with `SignerRejected`. The nonce is still good.",
            "SignerRejected",
          ],
        ],
      },
    ],
  },
  "reference/siwe/connect": {
    question: "How many prompts does the user see?",
    paths: [
      {
        label: "One prompt",
        summary: "A wallet with ERC-7846 connects and signs at once.",
        demo: {
          api: "Siwe.connect(wallet, fields)",
          app: "Browser",
          moves: [
            ["store", "wallet A", "State", "Connecting"],
            ["Wallet", "wallet_connect", "Signature", "0x4b1d…1c"],
            ["Wallet", "eth_requestAccounts", "Reply", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Reply", "Chain 1"],
            ["store", "wallet A", "State", "Connected"],
          ],
        },
        names: ["Start", "Prompt", "Accounts", "Chain", "State"],
        steps: [
          ["Program", "Check the fields, and set `Connecting`.", "Connecting"],
          ["Wallet", "Prompt once: which account, and the message to sign.", "wallet_connect"],
          ["Wallet", "Give the accounts, with no second prompt.", "eth_requestAccounts"],
          ["Wallet", "Give the chain.", "eth_chainId"],
          ["Program", "Set `Connected`, and give the message with its signature.", "Signed in"],
        ],
      },
      {
        label: "Two prompts",
        summary: "A wallet that does not know the method.",
        demo: {
          api: "Siwe.connect(wallet, fields)",
          app: "Browser",
          moves: [
            ["Wallet", "wallet_connect", "Reply", "-32601", true],
            ["Wallet", "eth_requestAccounts", "Reply", "0xf39f…2266"],
            ["Wallet", "eth_chainId", "Reply", "Chain 1"],
            ["store", "wallet A", "State", "Connected"],
            ["Wallet", "message", "Signature", "0x4b1d…1c"],
          ],
        },
        names: ["Unknown", "Accounts", "Chain", "State", "Sign"],
        steps: [
          ["Wallet", "Refuse the method, with no prompt.", "wallet_connect"],
          ["Wallet", "Prompt a first time, for the account.", "eth_requestAccounts"],
          ["Wallet", "Give the chain.", "eth_chainId"],
          ["Program", "Set `Connected`.", "Connected"],
          ["Wallet", "Prompt a second time, for the signature.", "personal_sign"],
        ],
      },
      {
        label: "Refused",
        summary: "The user closes the prompt that connects.",
        demo: {
          api: "Siwe.connect(wallet, fields)",
          app: "Browser",
          moves: [
            ["store", "wallet A", "State", "Connecting"],
            ["Wallet", "wallet_connect", "Reply", "4001", true],
            ["store", "none", "State", "Disconnected", true],
          ],
        },
        names: ["Start", "Refuse", "Restore"],
        steps: [
          ["Program", "Set `Connecting`.", "Connecting"],
          ["Wallet", "The user says no. Nothing else is asked.", "User refusal"],
          ["Program", "Set the state it had, and fail with `SignerRejected`.", "SignerRejected"],
        ],
      },
    ],
  },
  "reference/siwe/verify": {
    question: "Which checks need a request?",
    paths: [
      {
        label: "A key",
        summary: "Everything is checked on your server.",
        demo: {
          api: "Siwe.verify(signed, { domain })",
          app: "Server",
          moves: [
            ["test", ["example.com", "example.com"], "Checks", "Rules"],
            ["hash", ["EIP-191", "message"], "Digest", "0x67e4…29d0"],
            ["test", ["0xf39f…2266", "0xf39f…2266"], "Checks", "Signed"],
            ["store", "9f2c…d354", "Nonce", "Taken"],
          ],
        },
        names: ["Rules", "Digest", "Account", "Nonce"],
        steps: [
          ["Program", "Read the text, and compare its fields and its times.", "Domain · times"],
          ["Program", "Hash the text as the wallet did.", "EIP-191 digest"],
          ["Program", "Recover who signed: it is the account of the message.", "Address match"],
          ["Service", "Take the nonce, and give the message.", "take(nonce)"],
        ],
      },
      {
        label: "A contract",
        summary: "A smart wallet has no key: the node is asked once.",
        demo: {
          api: "Siwe.verify(signed, { domain })",
          app: "Server",
          moves: [
            ["test", ["example.com", "example.com"], "Rules", "Passed"],
            ["test", ["no key", "0x5afe…01"], "Match", "No", true],
            ["Node", "validator", "Match", "Yes"],
            ["store", "9f2c…d354", "Nonce", "Taken"],
          ],
        },
        names: ["Rules", "No key", "Ask", "Nonce"],
        steps: [
          ["Program", "Read the text, and compare its fields and its times.", "Domain · times"],
          ["Program", "No key signed for this account: it may be a contract.", "No key match"],
          ["Node", "Ask the contract, in one `eth_call`, whether it signed.", "Validator eth_call"],
          ["Service", "Take the nonce, and give the message.", "take(nonce)"],
        ],
      },
      {
        label: "Another site",
        summary: "A signature the user gave to another site.",
        demo: {
          api: "Siwe.verify(signed, { domain })",
          app: "Server",
          moves: [
            ["decode", "message", "Domain", "evil.example"],
            ["test", ["evil.example", "example.com"], "Rules", "Refused", true],
          ],
        },
        names: ["Read", "Refuse"],
        steps: [
          ["Program", "Read the text. Its form is right.", "Read the message"],
          [
            "Program",
            "Fail with `SiweRefused`, whose `reason` is `Domain`. The nonce is not taken.",
            "SiweRefused",
          ],
        ],
      },
    ],
  },
  "reference/siwe/nonces": {
    question: "How is a nonce used only once?",
    paths: [
      {
        label: "Two at once",
        summary: "Two requests arrive together with the same nonce.",
        demo: {
          api: "Siwe.nonce → take(nonce)",
          moves: [
            ["hash", "16 bytes", "Nonce", "9f2c…d354"],
            ["store", "9f2c…d354", "Store", "1 nonce"],
            ["store", "request A", "Store", "Empty"],
            ["store", "request B", "Request B", "Refused", true],
          ],
        },
        names: ["Make", "Keep", "First", "Second"],
        steps: [
          ["Program", "Draw 16 random bytes, and write them as 32 characters.", "Random bytes"],
          ["Service", "Keep the nonce, with the time it is over.", "keep(nonce)"],
          ["Service", "The first request takes it: `true`.", "take(nonce)"],
          ["Service", "The second finds nothing: `false`, and `SiweRefused`.", "take(nonce)"],
        ],
      },
      {
        label: "Too late",
        summary: "The user leaves the prompt open for a quarter of an hour.",
        demo: {
          api: "Siwe.nonce → take(nonce)",
          moves: [
            ["store", "9f2c…d354", "Store", "Until 12:10"],
            ["wait", "15 min", "Time", "12:15"],
            ["test", ["12:15", "12:10"], "Store", "Too late", true],
          ],
        },
        names: ["Keep", "Wait", "Refuse"],
        steps: [
          ["Service", "Keep the nonce for 10 minutes.", "keep(nonce)"],
          ["Program", "The user signs 15 minutes later.", "15 minutes"],
          ["Service", "The nonce is over: `false`, and `SiweRefused`.", "take(nonce)"],
        ],
      },
    ],
  },
  "reference/siwe/recap": {
    question: "How does the user know what is granted?",
    paths: [
      {
        label: "Grant",
        summary: "The same grant is written twice: for the server, and for the user.",
        demo: {
          api: "Recap.fields → Recap.of",
          moves: [
            ["pack", "files/read", "Resource", "urn:recap:…"],
            ["pack", "files/read", "Statement", "'read'"],
            ["test", ["statement", "resource"], "Grant", "read"],
          ],
        },
        names: ["Data", "Words", "Compare"],
        steps: [
          ["Program", "Encode the grant, as the last resource of the message.", "Recap.encode"],
          ["Program", "Write it as a sentence, at the end of the statement.", "Recap.statement"],
          ["Program", "On the server, both say the same: give the grant.", "Recap.of"],
        ],
      },
      {
        label: "Not told",
        summary: "A message grants more than its statement says.",
        demo: {
          api: "Recap.of(message)",
          moves: [
            ["decode", "urn:recap:…", "Resource", "write"],
            ["test", ["'read'", "'write'"], "Grant", "Refused", true],
          ],
        },
        names: ["Read", "Refuse"],
        steps: [
          ["Program", "Read the grant in the last resource.", "Recap.decode"],
          ["Program", "The user read something else: fail with `RecapError`.", "RecapError"],
        ],
      },
    ],
  },
  "reference/coinbase": {
    question: "Who answers a request: the popup, the page or a node?",
    paths: [
      {
        label: "Popup",
        summary: "Open the popup in the click, agree on a key, and get the account.",
        demo: {
          api: "Connection.connect → popup",
          moves: [
            ["test", ["window.open", "in the click"], "Popup", "Open"],
            ["Wallet", "public key", "Key", "shared"],
            ["Wallet", "wallet_connect", "Account", "0xf39f…2266"],
            ["Store", "keys + account", "Key", "kept"],
          ],
        },
        names: ["Open", "Agree", "Approve", "Keep"],
        steps: [
          [
            "Program",
            "Call `window.open` in the click, before anything is waited for.",
            "window.open",
          ],
          ["Wallet", "Say `PopupLoaded`, then exchange public keys with the page.", "handshake"],
          ["Wallet", "The user approves `wallet_connect` with their passkey.", "wallet_connect"],
          ["Service", "Keep the keys and the account in the `KeyValueStore`.", "Store session"],
        ],
      },
      {
        label: "Reload",
        summary: "Read the account from the store, without a popup.",
        demo: {
          api: "Connection.reconnect → eth_accounts",
          moves: [
            ["Store", "coinbase/keys.coinbase.com", "Session", "Found"],
            ["select", ["session", "popup"], "Answer", "session"],
            ["decode", "session", "Account", "0xf39f…2266"],
          ],
        },
        names: ["Read", "Choose", "Answer"],
        steps: [
          ["Service", "Read the session the last visit left in the store.", "Read session"],
          ["Program", "Find an account in it: the popup is not needed.", "No popup"],
          ["Program", "Answer `eth_accounts` and `eth_chainId` from it.", "eth_accounts"],
        ],
      },
      {
        label: "Batch status",
        summary: "Ask the node the wallet named, since the popup does not answer this.",
        demo: {
          api: "CoinbaseWallet → wallet_getCallsStatus",
          moves: [
            ["select", ["node", "popup"], "Answer", "node"],
            ["Base", "wallet_getCallsStatus", "Status", "200"],
          ],
        },
        names: ["Choose", "Ask"],
        steps: [
          ["Program", "Find the node the wallet named for the chain, in the session.", "Find node"],
          ["Node", "Answer the status of the batch over HTTP.", "wallet_getCallsStatus"],
        ],
      },
    ],
  },
  "reference/wallets": {
    question: "How does the picker find wallets without asking for accounts?",
    paths: [
      {
        label: "Announcements",
        summary: "Listen for installed wallets and build the list as providers respond.",
        demo: {
          api: "Wallets.browser → Wallets.changes",
          moves: [
            ["store", "window", "Listener", "On"],
            ["store", "request", "Events", "1 request"],
            ["announce", "announce", "ID", "io.metamask"],
            ["decode", "info.rdns", "ID", "io.metamask"],
            ["store", "io.metamask", "Events", "1 wallet"],
          ],
        },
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
            "Use `info.rdns` as the ID. The first provider with an ID keeps it.",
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
        summary: "Replace the injected fallback when a named provider appears.",
        demo: {
          api: "Wallets.browser → late announcement",
          moves: [
            ["wait", "1 turn", "Provider", "Injected"],
            ["store", "injected", "ID", "injected"],
            ["announce", "named wallet", "Provider", "MetaMask"],
            ["select", ["injected", "io.metamask"], "ID", "io.metamask"],
          ],
        },
        names: ["Injected", "Fallback", "Discover", "Remove"],
        steps: [
          [
            "Service",
            "After one event-loop turn, no wallet has announced itself: take `window.ethereum`.",
            "window.ethereum",
          ],
          ["Program", "Show it as `Browser wallet` with ID `injected`.", "Browser wallet"],
          ["Wallet", "Announce itself late, with this provider or another.", "Named provider"],
          [
            "Service",
            "Remove `injected` and publish the named wallet only once.",
            "Remove injected",
          ],
        ],
      },
      {
        label: "Server",
        summary: "Build an empty wallet list outside the browser.",
        demo: {
          api: "Wallets.browser → Wallets.of([])",
          moves: [
            ["store", "server", "Window", "None"],
            ["store", "[]", "Wallets", "[]"],
            ["decode", "[]", "Stream", "Ended"],
          ],
        },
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
      {
        label: "Revoking",
        summary: "Have the wallet forget the page when the user disconnects.",
        demo: {
          api: "Wallets.map(Wallets.revoking)",
          moves: [
            ["store", "left", "State", "Left"],
            ["Wallet", "revoke eth_accounts", "Access", "None"],
          ],
        },
        names: ["Leave", "Forget"],
        steps: [
          ["Program", "Run `Connection.disconnect`: the state changes first.", "Disconnected"],
          [
            "Wallet",
            "Give up the page’s permission on `eth_accounts`, within one second.",
            "Revoke permission",
          ],
        ],
      },
    ],
  },
  "reference/mnemonic": {
    question: "What is derived from a phrase, and when?",
    paths: [
      {
        label: "Accounts",
        summary: "Turn a phrase from the environment into a signer with two accounts.",
        demo: {
          api: "Mnemonic.make → Mnemonic.signer",
          moves: [
            ["test", ["12 words", "checksum"], "Phrase", "Checked"],
            ["hash", "2048 rounds", "Seed", "64 bytes"],
            ["hash", ["seed", "path(0)"], "Accounts", "0xf39f…2266"],
            ["hash", ["seed", "path(1)"], "Accounts", "0x7099…79C8"],
          ],
        },
        names: ["Check", "Seed", "First", "Second"],
        steps: [
          ["Program", "Check the words against the list, and their checksum.", "Mnemonic.make"],
          ["Program", "Make the seed of the phrase, once for every path.", "One seed"],
          ["Program", "Derive the first key: its account signs by default.", "m/44'/60'/0'/0/0"],
          ["Program", "Derive the second one from the same seed.", "m/44'/60'/0'/0/1"],
        ],
      },
    ],
  },
  "reference/mnemonic/signer": {
    question: "Which key of the phrase signs?",
    paths: [
      {
        label: "Second account",
        summary: "Derive both keys once, then sign with the one `from` names.",
        demo: {
          api: "Mnemonic.signer → from: second",
          moves: [
            ["hash", ["phrase", "passphrase"], "Seed", "64 bytes"],
            ["hash", ["path(0)", "path(1)"], "Accounts", "2 accounts"],
            ["select", ["0xf39f…", "0x7099…"], "Accounts", "0x7099…"],
            ["sign", "from the second", "Signature", "65 bytes"],
          ],
        },
        names: ["Seed", "Derive", "Select", "Sign"],
        steps: [
          ["Program", "Make the seed when the layer is built.", "One seed"],
          ["Program", "Derive a key per path, in the order of `paths`.", "One key per path"],
          ["Signer", "Find the account `from` names. With none, take the first.", "from: second"],
          ["Signer", "Sign with its key, here. Nothing is asked.", "Second signature"],
        ],
      },
      {
        label: "Wrong path",
        summary: "Fail the layer before anything can be signed.",
        demo: {
          api: 'paths: ["44/60/0"]',
          moves: [
            ["hash", "phrase", "Seed", "64 bytes"],
            ["test", ["44/60/0", "m/…"], "Path", "Not a path", true],
            ["store", "InvalidPath", "Layer", "Not built", true],
          ],
        },
        names: ["Seed", "Read", "Fail"],
        steps: [
          ["Program", "Make the seed of the phrase.", "One seed"],
          ["Program", "Read the path: it does not start at `m`.", "Read the path"],
          ["Program", "Fail with `InvalidPath`. The layer is not built.", "InvalidPath"],
        ],
      },
    ],
  },
  "reference/mnemonic/generate": {
    question: "Where do the twelve words come from?",
    paths: [
      {
        label: "12 words",
        summary: "Turn 16 random bytes and four bits of checksum into words.",
        demo: {
          api: "Mnemonic.generate(english)",
          moves: [
            ["store", "getRandomValues", "Bits", "128 random"],
            ["hash", "128 random", "Bits", "128 + 4"],
            ["select", ["word 0", "word 1427", "word 2047"], "Word", "word 1427"],
            ["pack", "12 words", "Phrase", "Redacted"],
          ],
        },
        names: ["Random", "Checksum", "Words", "Return"],
        steps: [
          ["Program", "Take 16 bytes from the platform's `crypto`.", "getRandomValues"],
          ["Program", "Add the first four bits of their SHA-256.", "SHA-256 checksum"],
          ["Program", "Read 11 bits at a time: each is the place of a word.", "11 bits a word"],
          ["Program", "Join the words, in a `Redacted`.", "Redacted phrase"],
        ],
      },
    ],
  },
  "reference/mnemonic/make": {
    question: "What stops a phrase with a mistake in it?",
    paths: [
      {
        label: "Valid phrase",
        summary: "Put the spaces right, look up each word and compare the checksum.",
        demo: {
          api: "Mnemonic.make(typed, english)",
          moves: [
            ["decode", "typed text", "Words", "12 words"],
            ["test", ["12 words", "English list"], "Words", "All found"],
            ["test", ["4 bits", "SHA-256"], "Checksum", "Equal"],
            ["pack", "12 words", "Phrase", "Redacted"],
          ],
        },
        names: ["Read", "Look up", "Checksum", "Return"],
        steps: [
          ["Program", "Put capitals and spaces right, then count the words.", "Count the words"],
          ["Program", "Find the place of each word in the list.", "Look up words"],
          ["Program", "Make the checksum again and compare it.", "SHA-256 checksum"],
          ["Program", "Give the phrase, marked as checked.", "Mnemonic.Mnemonic"],
        ],
      },
      {
        label: "Swapped words",
        summary: "Every word is in the list, and the checksum says they are no phrase.",
        demo: {
          api: "Mnemonic.make → Checksum",
          moves: [
            ["test", ["12 words", "English list"], "Words", "All found"],
            ["test", ["4 bits", "SHA-256"], "Checksum", "Different", true],
            ["store", "Checksum", "Failure", "MnemonicError", true],
          ],
        },
        names: ["Look up", "Checksum", "Fail"],
        steps: [
          ["Program", "Find every word in the list.", "Look up words"],
          ["Program", "The checksum of these words in this order is another.", "SHA-256 checksum"],
          ["Program", "Fail with `Checksum`. No key is derived.", "Checksum"],
        ],
      },
    ],
  },
  "reference/mnemonic/private-key": {
    question: "How does one seed give the key at a path?",
    paths: [
      {
        label: "Third account",
        summary: "Walk from the root of the seed to the key at `Mnemonic.path(2)`.",
        demo: {
          api: "toSeed → privateKey(path(2))",
          moves: [
            ["hash", "2048 rounds", "Seed", "64 bytes"],
            ["hash", "64 bytes", "Key", "root m"],
            ["hash", ["root m", "44' 60' 0'"], "Key", "m/44'/60'/0'"],
            ["hash", ["m/44'/60'/0'", "0", "2"], "Key", "<redacted>"],
          ],
        },
        names: ["Seed", "Root", "Hardened", "Account"],
        steps: [
          ["Program", "Make the seed of the phrase: the slow part, done once.", "PBKDF2"],
          ["Program", "One HMAC-SHA512 of the seed gives the root key.", "Root key"],
          ["Program", "One more per hardened index, from the private key.", "44' / 60' / 0'"],
          [
            "Program",
            "The last two are derived from the public key. The result is `Redacted`.",
            "0 / 2",
          ],
        ],
      },
    ],
  },
  "reference/mnemonic/address": {
    question: "How does a server give addresses with no key?",
    paths: [
      {
        label: "Customer 7",
        summary: "Go from the text of an extended public key to one address below it.",
        demo: {
          api: "Mnemonic.address(xpub, 7)",
          moves: [
            ["test", ["xpub6…", "checksum"], "Text", "Equal"],
            ["decode", "78 bytes", "Public key", "point, chain code"],
            ["hash", ["point, chain code", "7"], "Public key", "point of 7"],
            ["hash", "point of 7", "Address", "20 bytes"],
          ],
        },
        names: ["Checksum", "Read", "Child", "Address"],
        steps: [
          ["Program", "Read the 111 characters, and compare the checksum.", "SHA-256 checksum"],
          ["Program", "Take the public key and the chain code out of them.", "Public key"],
          ["Program", "One HMAC-SHA512 with the index gives what is added to the key.", "Index 7"],
          ["Program", "Hash the new public key. No private key was there.", "Keccak-256"],
        ],
      },
      {
        label: "Hardened path",
        summary: "Refuse a path that only a private key can follow.",
        demo: {
          api: "Mnemonic.xpubAt → Hardened",
          moves: [
            ["test", ["xpub6…", "checksum"], "Text", "Equal"],
            ["test", ["m/0'", "public key"], "Path", "Hardened", true],
            ["store", "Hardened", "Failure", "MnemonicError", true],
          ],
        },
        names: ["Checksum", "Path", "Fail"],
        steps: [
          ["Program", "Read the 111 characters, and compare the checksum.", "SHA-256 checksum"],
          ["Program", "Find an index with `'`: it is derived from the private key.", "0'"],
          ["Program", "Fail with `Hardened`. The phrase gives that one.", "Hardened"],
        ],
      },
    ],
  },
  "reference/transaction/parse": {
    question: "How do bytes become a transaction again?",
    paths: [
      {
        label: "Signed",
        summary: "Read a WETH deposit that was mined, with its signature.",
        demo: {
          api: "Transaction.parse(raw)",
          moves: [
            ["decode", "0x02f8…3425", "Type", "eip1559"],
            ["decode", "122 bytes", "Transaction", "12 items"],
            ["pack", ["chain 1", "nonce 15649", "2.9 ETH"], "Transaction", "9 fields"],
            ["pack", ["1", "0xa6ea…20aa", "0x0556…3425"], "Signature", "r, s, parity"],
          ],
        },
        names: ["Type", "List", "Fields", "Signed"],
        steps: [
          ["Program", "Take the type from the first byte, `0x02`.", "First byte: 0x02"],
          ["Program", "Read the bytes that follow as one RLP list.", "RLP list"],
          ["Program", "Read the first 9 items, each as the field it is in this type.", "9 fields"],
          ["Program", "Read the last 3 as `yParity`, `r` and `s`.", "yParity, r, s"],
        ],
      },
      {
        label: "Not signed",
        summary: "Read the bytes of a payment that waits for its signature.",
        demo: {
          api: "Transaction.parse(unsigned)",
          moves: [
            ["decode", "0x02ef…80c0", "Type", "eip1559"],
            ["decode", "48 bytes", "Transaction", "9 items"],
            ["pack", ["chain 1", "nonce 7", "0.01 ETH"], "Transaction", "9 fields"],
            ["test", ["9 items", "12 if signed"], "Signature", "undefined"],
          ],
        },
        names: ["Type", "List", "Fields", "End"],
        steps: [
          ["Program", "Take the type from the first byte.", "First byte: 0x02"],
          ["Program", "Read an RLP list of 9 items, where a signed one has 12.", "RLP list"],
          ["Program", "Read every item as its field.", "9 fields"],
          ["Program", "Give no signature: nothing follows the fields.", "No signature"],
        ],
      },
      {
        label: "Written another way",
        summary: "Refuse a nonce that starts with a zero byte, as a node does.",
        demo: {
          api: "Transaction.parse → InvalidBytes",
          moves: [
            ["decode", "0x02f8…3425", "Type", "eip1559"],
            ["decode", "123 bytes", "Transaction", "12 items"],
            ["test", ["nonce", "0x003d21"], "Error", "InvalidBytes", true],
          ],
        },
        names: ["Type", "List", "Refuse"],
        steps: [
          ["Program", "Take the type from the first byte.", "First byte: 0x02"],
          ["Program", "Read the RLP list and its 12 items.", "RLP list"],
          [
            "Program",
            "Fail on the nonce: other bytes for the same number would have another hash.",
            "Leading zero",
          ],
        ],
      },
    ],
  },
  "reference/transaction/sender": {
    question: "Who sent a transaction that does not name its sender?",
    paths: [
      {
        label: "Signed",
        summary: "Find the account behind a WETH deposit from its bytes alone.",
        demo: {
          api: "Transaction.sender(raw)",
          moves: [
            ["decode", "0x02f8…3425", "Transaction", "9 fields"],
            ["pack", ["0x02", "9 fields"], "Transaction", "55 bytes"],
            ["hash", "55 bytes", "Digest", "0xae8c…32ef"],
            ["pack", ["0xae8c…32ef", "r, s, parity"], "Sender", "Public key"],
            ["hash", "Public key", "Sender", "0x977f…5f74"],
          ],
        },
        names: ["Read", "Write", "Digest", "Recover", "Address"],
        steps: [
          ["Program", "Read the fields and the signature.", "Transaction.parse"],
          ["Program", "Write the fields again, without the signature.", "What was signed"],
          ["Program", "Hash those bytes: it is what the account signed.", "Transaction.digest"],
          ["Program", "Recover the public key from the hash and the signature.", "Recover key"],
          ["Program", "Take the address of that key.", "0x977f…5f74"],
        ],
      },
      {
        label: "Not signed",
        summary: "Bytes without a signature have no sender.",
        demo: {
          api: "Transaction.sender → InvalidBytes",
          moves: [
            ["decode", "0x02ef…80c0", "Transaction", "9 fields"],
            ["test", ["signature", "undefined"], "Error", "InvalidBytes", true],
          ],
        },
        names: ["Read", "Refuse"],
        steps: [
          ["Program", "Read the fields. No signature follows them.", "Transaction.parse"],
          ["Program", "Fail: there is no key to recover.", "No sender"],
        ],
      },
    ],
  },
  "reference/transaction/serialize": {
    question: "What are the bytes of a payment, before and after it is signed?",
    paths: [
      {
        label: "To be signed",
        summary: "Write a payment of 0.01 ETH for the machine that signs it.",
        demo: {
          api: "Transaction.serialize(payment)",
          moves: [
            ["test", ["maxFeePerGas", "set"], "Type", "eip1559"],
            ["pack", ["chain 1", "nonce 7", "0.01 ETH"], "List", "9 items"],
            ["pack", ["0x02", "9 items"], "Bytes", "49 bytes"],
          ],
        },
        names: ["Type", "Fields", "Bytes"],
        steps: [
          ["Program", "Choose the type from the fields that are set.", "Type: eip1559"],
          [
            "Program",
            "Write each field of that type in order, and fail on one that does not fit.",
            "9 fields",
          ],
          ["Program", "Write the list as RLP after the byte of the type.", "0x02 and RLP"],
        ],
      },
      {
        label: "To be sent",
        summary: "Write the same payment with its signature at the end.",
        demo: {
          api: "Transaction.serialize(payment, signature)",
          moves: [
            ["pack", ["chain 1", "nonce 7", "0.01 ETH"], "List", "9 items"],
            ["pack", ["1", "0xcba6…0738", "0x710f…05fa"], "List", "12 items"],
            ["pack", ["0x02", "12 items"], "Bytes", "117 bytes"],
          ],
        },
        names: ["Fields", "Signed", "Bytes"],
        steps: [
          ["Program", "Write the same 9 fields.", "9 fields"],
          ["Program", "Add `yParity`, `r` and `s` after them.", "yParity, r, s"],
          ["Program", "Write the list as RLP: these are the bytes a node takes.", "0x02 and RLP"],
        ],
      },
      {
        label: "Legacy",
        summary: "Put the chain where the signature goes, so that it is signed too.",
        demo: {
          api: "Transaction.serialize(legacy)",
          moves: [
            ["test", ["gasPrice", "set"], "Type", "legacy"],
            ["pack", ["nonce 7", "30 gwei", "0.01 ETH"], "List", "6 items"],
            ["pack", ["6 items", "chain 1", "0, 0"], "List", "9 items"],
            ["pack", ["no type", "9 items"], "Bytes", "44 bytes"],
          ],
        },
        names: ["Type", "Fields", "Chain", "Bytes"],
        steps: [
          ["Program", "Choose `legacy`: `gasPrice` is set, and no access list.", "Type: legacy"],
          ["Program", "Write its 6 fields. The chain is not one of them.", "6 fields"],
          [
            "Program",
            "Add the chain id and two zeros, as EIP-155 says: the signature is for that chain.",
            "EIP-155",
          ],
          ["Program", "Write the list as RLP, with no byte before it.", "RLP"],
        ],
      },
    ],
  },
  "reference/transaction/digest": {
    question: "What does an account sign when it signs a transaction?",
    paths: [
      {
        label: "Payment",
        summary: "Hash a payment of 0.01 ETH, written without a signature.",
        demo: {
          api: "Transaction.digest(payment)",
          moves: [
            ["pack", ["0x02", "9 fields"], "Bytes", "49 bytes"],
            ["hash", "49 bytes", "Digest", "0x6ba6…5e85"],
          ],
        },
        names: ["Write", "Hash"],
        steps: [
          ["Program", "Write the transaction without a signature.", "Transaction.serialize"],
          ["Program", "Hash the 49 bytes with Keccak-256.", "0x6ba6…5e85"],
        ],
      },
      {
        label: "Another chain",
        summary: "The same payment on another chain is something else to sign.",
        demo: {
          api: "Transaction.digest({ …payment, chainId: 10 })",
          moves: [
            ["pack", ["0x02", "chain 10", "8 fields"], "Bytes", "49 bytes"],
            ["hash", "49 bytes", "Digest", "0x0160…91ea"],
          ],
        },
        names: ["Write", "Hash"],
        steps: [
          ["Program", "Write the same transaction with `chainId` 10.", "One byte differs"],
          [
            "Program",
            "Get another hash: a signature for one chain is none for the other.",
            "0x0160…91ea",
          ],
        ],
      },
    ],
  },
  "reference/transaction/hash": {
    question: "How is the hash known before the transaction is sent?",
    paths: [
      {
        label: "Signed payment",
        summary: "Hash the very bytes a node will be given.",
        demo: {
          api: "Transaction.hash(payment, signature)",
          moves: [
            ["pack", ["0x02", "9 fields", "r, s, parity"], "Bytes", "117 bytes"],
            ["hash", "117 bytes", "Hash", "0x9f1e…e7af"],
          ],
        },
        names: ["Write", "Hash"],
        steps: [
          [
            "Program",
            "Write the transaction with its signature: what will be sent.",
            "Transaction.serialize",
          ],
          ["Program", "Hash the 117 bytes with Keccak-256, as every node will.", "0x9f1e…e7af"],
        ],
      },
    ],
  },
  "reference/delegation": {
    question: "What does it change for an account to delegate?",
    paths: [
      {
        label: "Delegating",
        summary: "An account signs, a transaction carries it, and a call to the account runs code.",
        demo: {
          api: "Delegation.set → Delegation.get",
          moves: [
            ["pack", ["chain 1", "simple7702", "nonce 7"], "Signed", "3 fields"],
            ["sign", "0x0091…8826", "Signed", "r, s, parity"],
            ["Node", "0x04…", "Code", "0xef0100e6ca…"],
            ["Node", "call to account", "Runs", "simple7702"],
          ],
        },
        names: ["Fields", "Sign", "Mine", "Call"],
        steps: [
          [
            "Program",
            "Name the chain, the contract and the nonce of the account.",
            "Authorization",
          ],
          ["Signer", "Sign the hash of the three.", "Delegation.digest"],
          [
            "Node",
            "Mine a transaction that carries it: the code of the account names the contract.",
            "Type eip7702",
          ],
          [
            "Chain",
            "Run the code of the contract, on the storage of the account, when it is called.",
            "Account runs code",
          ],
        ],
      },
    ],
  },
  "reference/delegation/batching": {
    question: "What does a batch ask of the node before it goes out?",
    paths: [
      {
        label: "Delegates already",
        summary: "One request more than a single call.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "eth_getCode", "Code", "0xef0100e6ca…"],
            ["pack", ["approve", "deposit"], "Batch", "0x34fcd5be…"],
            ["Node", "fees, gas, nonce", "Fields", "Set"],
            ["Node", "raw", "Batch", "0x4f…85"],
          ],
        },
        names: ["Code", "Encode", "Fields", "Send"],
        steps: [
          ["Node", "Say what the account runs: the contract of the batch.", "eth_getCode"],
          ["Program", "Encode the calls with `delegate.encode`.", "One call"],
          ["Node", "Give the fees, the gas and the nonce, as for any call.", "Local signer"],
          ["Node", "Take a transaction of the account to itself.", "eth_sendRawTransaction"],
        ],
      },
      {
        label: "Has to delegate",
        summary: "Check the contract, estimate twice, then sign that the account delegates.",
        demo: {
          api: "Tx.send([approve, deposit])",
          moves: [
            ["Node", "eth_getCode", "Account", "0x"],
            ["Node", "code of delegate", "Contract", "There"],
            ["Node", "gas × 2", "Batch", "Both pass"],
            ["sign", "nonce 8", "Batch", "Authorized"],
            ["Node", "0x04…", "Account", "0xef0100e6ca…"],
          ],
        },
        names: ["Code", "Contract", "Estimate", "Sign", "Send"],
        steps: [
          ["Node", "Say that the account runs nothing.", "eth_getCode"],
          ["Node", "Say that the contract is on this chain.", "eth_getCode"],
          [
            "Node",
            "Estimate with an authorization and without. The same gas twice refuses the batch.",
            "eth_estimateGas × 2",
          ],
          ["Signer", "Sign for the nonce after the transaction’s.", "Authorization"],
          ["Node", "Take the batch and the authorization together.", "Type eip7702"],
        ],
      },
      {
        label: "A call reverts",
        summary: "Read which call failed out of what the account gives.",
        demo: {
          api: "Tx.send → TxReverted",
          moves: [
            ["Node", "eth_estimateGas", "Data", "0x5a154675…", true],
            ["decode", "ExecuteError", "Call", "1"],
            ["decode", "0x79012fb2…", "Reason", "MaxDeposit"],
          ],
        },
        names: ["Estimate", "Open", "Read"],
        steps: [
          ["Node", "Refuse the estimate with what the account reverts with.", "ExecutionReverted"],
          ["Program", "Take the index and the data of the call out of it.", "Call 1"],
          ["Program", "Read the data with the errors the calls declare.", "TxReverted"],
        ],
      },
    ],
  },
  "reference/delegation/set": {
    question: "How does an account delegate, and stop?",
    paths: [
      {
        label: "set",
        summary: "Send an empty transaction that carries the authorization.",
        demo: {
          api: "Delegation.set(simple7702)",
          moves: [
            ["Node", "pending count", "Nonce", "7"],
            ["sign", ["simple7702", "nonce 8"], "Tx", "Authorized"],
            ["Node", "0x04…, to 0x0", "Tx", "0xd8…72"],
            ["Node", "receipt", "Code", "0xef0100e6ca…"],
          ],
        },
        names: ["Nonce", "Sign", "Send", "Receipt"],
        steps: [
          ["Node", "Give the next nonce of the account.", "eth_getTransactionCount"],
          ["Signer", "Sign the authorization for the nonce after it.", "Nonce n + 1"],
          ["Node", "Take a transaction to the zero address, with no data.", "Type eip7702"],
          ["Program", "Receive the receipt. The account runs the contract.", "Delegated"],
        ],
      },
      {
        label: "revoke",
        summary: "Delegate to the zero address, which takes the code away.",
        demo: {
          api: "Delegation.revoke",
          moves: [
            ["sign", ["0x0000…0000", "nonce 8"], "Tx", "Authorized"],
            ["Node", "0x04…, to 0x0", "Tx", "0xde…6a"],
            ["Node", "receipt", "Code", "0x"],
          ],
        },
        names: ["Sign", "Send", "Receipt"],
        steps: [
          ["Signer", "Sign the authorization for the zero address.", "No contract"],
          ["Node", "Take the transaction.", "Type eip7702"],
          [
            "Program",
            "Receive the receipt. The account has no code, and its storage is as it was.",
            "Revoked",
          ],
        ],
      },
    ],
  },
  "reference/delegation/get": {
    question: "How is the contract of an account found?",
    paths: [
      {
        label: "Delegates",
        summary: "Read the address in the code of the account.",
        demo: {
          api: "Delegation.get(account)",
          moves: [
            ["Node", "eth_getCode", "Code", "0xef0100e6ca…"],
            ["test", ["23 bytes", "0xef0100"], "Code", "Delegated"],
            ["decode", "20 bytes", "Delegate", "0xe6ca…555b"],
          ],
        },
        names: ["Code", "Check", "Address"],
        steps: [
          ["Node", "Give the code of the account.", "eth_getCode"],
          ["Program", "See 23 bytes that start with `0xef0100`.", "A delegation"],
          ["Program", "Give the address that follows, in `Option.some`.", "Option.some"],
        ],
      },
      {
        label: "Does not",
        summary: "An account without code, and a contract, delegate to none.",
        demo: {
          api: "Delegation.get(account)",
          moves: [
            ["Node", "eth_getCode", "Code", "0x"],
            ["test", ["0 bytes", "0xef0100"], "Delegate", "None", true],
          ],
        },
        names: ["Code", "Check"],
        steps: [
          ["Node", "Give the code of the account: nothing.", "eth_getCode"],
          ["Program", "Give `Option.none`.", "Option.none"],
        ],
      },
    ],
  },
  "reference/delegation/check": {
    question: "Would the chain apply this authorization?",
    paths: [
      {
        label: "It would",
        summary: "Recover the account, then compare its code and its nonce.",
        demo: {
          api: "Delegation.check(authorization)",
          moves: [
            ["hash", ["chain 1", "0xe6ca…", "nonce 7"], "Digest", "0x0091…8826"],
            ["decode", "r, s, parity", "Account", "0xf39f…2266"],
            ["Node", "code, count", "State", "0x · 7"],
            ["test", ["nonce 7", "count 7"], "Account", "0xf39f…2266"],
          ],
        },
        names: ["Digest", "Recover", "Ask", "Compare"],
        steps: [
          ["Program", "Hash the three fields that were signed.", "Delegation.digest"],
          ["Program", "Recover the account from the signature.", "0xf39f…2266"],
          ["Node", "Give the code and the nonce of the account, together.", "2 requests"],
          ["Program", "Give the account: it is at the nonce that was signed.", "Applies"],
        ],
      },
      {
        label: "Nonce passed",
        summary: "The account sent something since it signed.",
        demo: {
          api: "Delegation.check → Delegation.Skipped",
          moves: [
            ["decode", "r, s, parity", "Account", "0xf39f…2266"],
            ["Node", "code, count", "State", "0x · 9"],
            ["test", ["nonce 7", "count 9"], "Reason", "nonce", true],
          ],
        },
        names: ["Recover", "Ask", "Compare"],
        steps: [
          ["Program", "Recover the account from the signature.", "0xf39f…2266"],
          ["Node", "Say that the account is at nonce 9.", "2 requests"],
          [
            "Program",
            "Fail with the reason `Nonce`. The chain would mine it and say nothing.",
            "Delegation.Skipped",
          ],
        ],
      },
    ],
  },
  "reference/signer/sign-authorization": {
    question: "What does an account sign for someone else to send?",
    paths: [
      {
        label: "One chain",
        summary: "Read the nonce of the account, and sign three fields.",
        demo: {
          api: "Signer.signAuthorization(simple7702)",
          moves: [
            ["Node", "pending count", "Nonce", "7"],
            ["hash", ["chain 1", "0xe6ca…", "nonce 7"], "Digest", "0x0091…8826"],
            ["sign", "0x0091…8826", "Signed", "r, s, parity"],
          ],
        },
        names: ["Nonce", "Digest", "Sign"],
        steps: [
          ["Node", "Give the next nonce of the account.", "eth_getTransactionCount"],
          ["Program", "Hash the chain, the contract and the nonce.", "Delegation.digest"],
          ["Signer", "Sign the hash. Nothing is sent.", "Authorization"],
        ],
      },
      {
        label: "Every chain",
        summary: "Sign for chain 0, at a nonce you give. No node is asked.",
        demo: {
          api: "Signer.signAuthorization → everyChain",
          moves: [
            ["hash", ["chain 0", "0xe6ca…", "nonce 7"], "Digest", "0x9cf6…ffd0"],
            ["sign", "0x9cf6…ffd0", "Signed", "r, s, parity"],
          ],
        },
        names: ["Digest", "Sign"],
        steps: [
          ["Program", "Hash chain 0, the contract and the nonce.", "Delegation.digest"],
          ["Signer", "Sign the hash. It is good on every chain.", "Authorization"],
        ],
      },
    ],
  },
  "reference/signature/recover-authorization": {
    question: "Who signed an authorization that names no account?",
    paths: [
      {
        label: "Signed",
        summary: "Hash the three fields, and recover the key.",
        demo: {
          api: "Signature.recoverAuthorization(…)",
          moves: [
            ["hash", ["chain 1", "0xe6ca…", "nonce 7"], "Digest", "0x0091…8826"],
            ["pack", ["0x0091…8826", "r, s, parity"], "Signer", "Public key"],
            ["hash", "Public key", "Signer", "0xf39f…2266"],
          ],
        },
        names: ["Digest", "Recover", "Address"],
        steps: [
          ["Program", "Hash the chain, the contract and the nonce.", "Delegation.digest"],
          ["Program", "Recover the public key from the hash and the signature.", "Recover key"],
          ["Program", "Take the address of that key.", "0xf39f…2266"],
        ],
      },
      {
        label: "Signed by nobody",
        summary: "Refuse what a chain refuses.",
        demo: {
          api: "Signature.recoverAuthorization(…)",
          moves: [
            ["decode", "yParity", "Parity", "27"],
            ["test", ["27", "0 or 1"], "Error", "Signature.Error", true],
          ],
        },
        names: ["Read", "Refuse"],
        steps: [
          ["Program", "Read the parity of the signature.", "yParity"],
          ["Program", "Fail: a parity is 0 or 1 in an authorization, and no other.", "No account"],
        ],
      },
    ],
  },
  "reference/safe/signer": {
    question: "What becomes of a submit with a Safe as the signer?",
    paths: [
      {
        label: "Two of three",
        summary: "Sign as one owner, and leave the transaction to the others.",
        demo: {
          api: "Tx.submit(calls)",
          moves: [
            ["Node", "eth_call", "Nonce", "42"],
            ["Queue", "waiting", "Nonce", "43"],
            ["hash", ["calls", "43"], "Hash", "0x9f…e1"],
            ["sign", "0x9f…e1", "Status", "1 of 2"],
            ["Queue", "put 0x9f…e1", "Status", "Waiting"],
          ],
        },
        names: ["Read", "Place", "Hash", "Sign", "Leave"],
        steps: [
          ["Node", "Read the owners, the threshold and the nonce of the Safe.", "eth_call"],
          ["Service", "One transaction waits at 42: this one goes after it.", "SafeQueue.waiting"],
          ["Program", "Hash the ten fields of the transaction, here.", "EIP-712 hash"],
          ["Signer", "The owner signs, and the signature is checked.", "signTypedData"],
          ["Service", "Keep it for the other owners.", "SafeQueue.put"],
        ],
      },
      {
        label: "One of three",
        summary: "Send at once when one signature is enough.",
        demo: {
          api: "Tx.submit(calls)",
          moves: [
            ["Node", "eth_call", "Nonce", "42"],
            ["Queue", "waiting", "Nonce", "42"],
            ["pack", ["calls", "owner"], "Call", "execTransaction"],
            ["Node", "execTransaction", "Hash", "0x3c…07"],
          ],
        },
        names: ["Read", "Place", "Pack", "Send"],
        steps: [
          ["Node", "Read the owners, the threshold and the nonce of the Safe.", "eth_call"],
          ["Service", "Nothing waits, so it is the next one the Safe runs.", "SafeQueue.waiting"],
          ["Program", "Name the owner as its approval: it is who sends.", "execTransaction"],
          ["Node", "The owner sends the transaction, and pays the gas.", "eth_sendRawTransaction"],
        ],
      },
    ],
  },
  "reference/safe/prepare": {
    question: "How do several calls become one transaction?",
    paths: [
      {
        label: "Two calls",
        summary: "Put them in one, at a nonce, and hash what the owners sign.",
        demo: {
          api: "Safe.prepare(safe, [approve, deposit])",
          moves: [
            ["Node", "eth_call", "Nonce", "42"],
            ["Node", "eth_getCode", "MultiSend", "Deployed"],
            ["pack", ["approve", "deposit"], "MultiSend", "2 calls"],
            ["hash", ["fields", "Safe"], "Hash", "0x9f…e1"],
          ],
        },
        names: ["Read", "Find", "Batch", "Hash"],
        steps: [
          ["Node", "Read the version and the next nonce of the Safe.", "eth_call"],
          ["Node", "The contract that runs several calls is on this chain.", "eth_getCode"],
          ["Program", "Write both calls in the data of one.", "MultiSendCallOnly"],
          ["Program", "Hash the ten fields, for this Safe on this chain.", "EIP-712 hash"],
        ],
      },
      {
        label: "Rejection",
        summary: "Cancel one that waits with an empty one of its nonce.",
        demo: {
          api: "Safe.rejection(transaction)",
          moves: [
            ["select", ["42", "the calls"], "Nonce", "42"],
            ["pack", ["42", "no data"], "Fields", "Empty call"],
            ["hash", ["fields", "Safe"], "Hash", "0x1d…88"],
          ],
        },
        names: ["Nonce", "Empty", "Hash"],
        steps: [
          ["Program", "Take the nonce of the transaction to cancel.", "Nonce 42"],
          ["Program", "Call the Safe itself, with no data and no ether.", "Empty call"],
          ["Program", "It has a hash of its own, for the owners to sign.", "EIP-712 hash"],
        ],
      },
    ],
  },
  "reference/safe/waiting": {
    question: "How does an owner know what they are about to sign?",
    paths: [
      {
        label: "Waiting",
        summary: "List what the owners still have to sign, each one checked.",
        demo: {
          api: "Safe.waiting(safe)",
          moves: [
            ["Node", "eth_call", "Next nonce", "42"],
            ["Queue", "waiting", "Found", "3"],
            ["hash", ["#41", "#42", "#43"], "Found", "3, each right"],
            ["test", ["#41", "next is 42"], "Found", "2, still waiting"],
          ],
        },
        names: ["Read", "List", "Hash", "Keep"],
        steps: [
          ["Node", "Read the owners and the nonce of the Safe.", "eth_call"],
          ["Service", "Give all that it holds as not executed.", "SafeQueue.waiting"],
          ["Program", "Hash each one again, and check who signed.", "EIP-712 hash"],
          ["Program", "Leave out 41: the Safe is past it.", "By nonce"],
        ],
      },
      {
        label: "Known",
        summary: "Name the function and its arguments, when they are exact.",
        demo: {
          api: "Safe.describe(transaction, [Erc20(USDC)])",
          moves: [
            ["test", ["0xA0b8…", "USDC"], "Contract", "Erc20"],
            ["decode", "0xa9059cbb…", "Call", "transfer"],
            ["test", ["encoded again", "data"], "Bytes", "The same"],
          ],
        },
        names: ["Address", "Decode", "Compare"],
        steps: [
          ["Program", "The call goes to a contract the program gave.", "Same address"],
          ["Program", "Read the function and its arguments from the data.", "Decode the data"],
          ["Program", "Encode them again: the bytes are the same.", "Compare"],
        ],
      },
      {
        label: "Unknown",
        summary: "Say no name for a contract nobody vouches for.",
        demo: {
          api: "Safe.describe(transaction, [Erc20(USDC)])",
          moves: [
            ["test", ["0xbad0…", "USDC"], "Contract", "Unknown", true],
            ["store", "name", "Call", "undefined"],
            ["store", "to, data", "Shown", "As it is"],
          ],
        },
        names: ["Address", "No name", "Show"],
        steps: [
          ["Program", "The call goes to another address.", "Another address"],
          ["Program", "It has no name, even if its data looks like a transfer.", "name: undefined"],
          ["Program", "Its line has the address, the amount and the data.", "UNKNOWN call"],
        ],
      },
      {
        label: "Refund",
        summary: "Say what the Safe pays beside the calls, and to whom.",
        demo: {
          api: "Safe.describe(transaction, [Erc20(USDC)])",
          moves: [
            ["test", ["gasPrice", "0"], "Refund", "Asked for", true],
            ["pack", ["gas", "gasPrice"], "At most", "500.25 USDC"],
            ["store", "last line", "Shown", "REFUND"],
          ],
        },
        names: ["Price", "Most", "Show"],
        steps: [
          ["Program", "The price of the gas is not 0: somebody asked to be paid.", "gasPrice"],
          ["Program", "Multiply it by all the gas that can be counted.", "atMost"],
          ["Program", "It is the last line, after the calls.", "Safe.Refund"],
        ],
      },
    ],
  },
  "reference/safe/get": {
    question: "How is a transaction found once the queue has dropped it?",
    paths: [
      {
        label: "Waiting",
        summary: "The queue has it, and its hash is computed here.",
        demo: {
          api: "Safe.get(safe, 0x9f…e1)",
          moves: [
            ["Queue", "get 0x9f…e1", "Found", "#42"],
            ["test", ["hash of the fields", "0x9f…e1"], "Hash", "The same"],
          ],
        },
        names: ["Ask", "Hash"],
        steps: [
          ["Service", "Give the fields and the signatures of this hash.", "SafeQueue.get"],
          ["Program", "Hash the fields again: they are of this hash.", "EIP-712 hash"],
        ],
      },
      {
        label: "Executed",
        summary: "The chain has all of it, in the transaction that ran it.",
        demo: {
          api: "Safe.get(safe, 0x9f…e1)",
          moves: [
            ["Queue", "get 0x9f…e1", "Fields", "Not there", true],
            ["Node", "eth_getLogs", "Ran in", "0x51…c4"],
            ["Node", "0x51…c4", "Fields", "In its calldata"],
            ["test", ["hash of the fields", "0x9f…e1"], "Hash", "The same"],
          ],
        },
        names: ["Ask", "Logs", "Calldata", "Hash"],
        steps: [
          ["Service", "It has dropped the transaction.", "SafeQueueError NotFound"],
          ["Node", "A log of the Safe has this hash.", "ExecutionSuccess"],
          ["Node", "Give the transaction that left the log.", "eth_getTransactionByHash"],
          ["Program", "Read the fields in its calldata, and hash them.", "EIP-712 hash"],
        ],
      },
    ],
  },
  "reference/safe/sign": {
    question: "What does an owner sign, and who computed it?",
    paths: [
      {
        label: "Honest",
        summary: "Hash the fields here, sign them, and check the signature.",
        demo: {
          api: "Safe.sign(transaction)",
          moves: [
            ["hash", "ten fields", "Hash", "0x9f…e1"],
            ["test", ["0x9f…e1", "safeTxHash"], "Hash", "The same"],
            ["Wallet", "signTypedData", "Signature", "0x7b…1c"],
            ["test", ["signer", "owner"], "Signature", "Of the owner"],
          ],
        },
        names: ["Hash", "Compare", "Sign", "Check"],
        steps: [
          ["Program", "Hash the fields the queue gave.", "EIP-712 hash"],
          ["Program", "It is the hash the queue gave with them.", "Compare the hashes"],
          ["Wallet", "Show the owner the ten fields, and sign.", "eth_signTypedData_v4"],
          ["Program", "Recover the account, and keep the signature.", "Recover the owner"],
        ],
      },
      {
        label: "A lie",
        summary: "Refuse a service that says another transaction than it holds.",
        demo: {
          api: "Safe.sign(transaction)",
          moves: [
            ["hash", "ten fields", "Hash", "0x66…d2"],
            ["test", ["0x66…d2", "0x9f…e1"], "Hash", "Mismatch", true],
            ["store", "nothing", "Signature", "None"],
          ],
        },
        names: ["Hash", "Compare", "Stop"],
        steps: [
          ["Program", "Hash the fields the queue gave.", "EIP-712 hash"],
          ["Program", "It is not the hash the queue names.", "SafeError Mismatch"],
          ["Program", "The owner is asked for nothing.", "Nothing is signed"],
        ],
      },
    ],
  },
  "reference/safe/propose": {
    question: "How does a transaction go from one owner to the next?",
    paths: [
      {
        label: "Propose",
        summary: "Leave a signed transaction where the other owners look.",
        demo: {
          api: "Safe.propose(signed)",
          moves: [
            ["test", ["signature", "owner"], "Signature", "Of the owner"],
            ["Queue", "put 0x9f…e1", "Queue", "1 of 2"],
            ["store", "0x9f…e1", "Handle", "safe"],
          ],
        },
        names: ["Check", "Leave", "Handle"],
        steps: [
          ["Program", "Check the hash and the signature once more.", "Recover the owner"],
          ["Service", "Keep the transaction, or add the new signature to it.", "SafeQueue.put"],
          ["Program", "`Safe.status` and `Tx.wait` take this handle.", "Tx.Handle"],
        ],
      },
      {
        label: "As text",
        summary: "Read what another owner sent by hand, and check it.",
        demo: {
          api: "Safe.fromJson(text)",
          moves: [
            ["decode", "text", "Fields", "10"],
            ["test", ["hash of the fields", "safeTxHash"], "Hash", "The same"],
            ["test", ["signature", "owner"], "Signature", "Of the owner"],
          ],
        },
        names: ["Read", "Hash", "Signers"],
        steps: [
          ["Program", "Read the text by its Schema.", "Schema"],
          ["Program", "Hash the fields: it is the hash of the text.", "EIP-712 hash"],
          ["Program", "Each signature is of the owner it names.", "Recover the owner"],
        ],
      },
      {
        label: "Changed on its way",
        summary: "Refuse a text whose amount somebody raised.",
        demo: {
          api: "Safe.fromJson(text)",
          moves: [
            ["decode", "text", "Fields", "10"],
            ["test", ["hash of the fields", "safeTxHash"], "Hash", "Mismatch", true],
            ["store", "nothing", "Transaction", "None"],
          ],
        },
        names: ["Read", "Hash", "Stop"],
        steps: [
          ["Program", "Read the text by its Schema.", "Schema"],
          ["Program", "The fields have another hash than the text says.", "SafeError Mismatch"],
          ["Program", "There is no transaction to sign.", "Nothing is given"],
        ],
      },
    ],
  },
  "reference/safe/execute": {
    question: "How are the signatures of two owners used?",
    paths: [
      {
        label: "Execute",
        summary: "Count who approved, then send with the signatures sorted.",
        demo: {
          api: "Safe.execute(transaction)",
          moves: [
            ["Node", "eth_call", "Approved", "2 needed"],
            ["test", ["alice", "bob"], "Approved", "2 of 2"],
            ["pack", ["0x7b…1c", "0x2a…1b"], "Signatures", "130 bytes"],
            ["Node", "execTransaction", "Hash", "0x3c…07"],
          ],
        },
        names: ["Read", "Count", "Pack", "Send"],
        steps: [
          ["Node", "Read the owners the Safe has now, and its nonce.", "eth_call"],
          ["Program", "Each signature is of an owner, and there are enough.", "Recover the owners"],
          ["Program", "Sort them by owner: the contract takes no other order.", "Safe.pack"],
          ["Node", "Whoever sends it pays the gas.", "eth_sendRawTransaction"],
        ],
      },
      {
        label: "It reverts",
        summary: "Say which call fails inside, before anything is sent.",
        demo: {
          api: "Safe.execute(transaction)",
          moves: [
            ["Node", "eth_estimateGas", "Execution", "GS013", true],
            ["Node", "eth_simulateV1", "Call 1", "Reverted", true],
            ["decode", "0x08c379a0…", "Reason", "paused"],
          ],
        },
        names: ["Estimate", "Simulate", "Reason"],
        steps: [
          ["Node", "The Safe says only that something failed.", "eth_estimateGas"],
          ["Node", "Run the calls from the Safe, one after the other.", "eth_simulateV1"],
          ["Program", "Fail with the call and its reason. Nothing was sent.", "TxReverted"],
        ],
      },
    ],
  },
  "reference/safe/status": {
    question: "How is it known that somebody else executed it?",
    paths: [
      {
        label: "Follow",
        summary: "The queue says who signed, and the node says it is over.",
        demo: {
          api: "Safe.changes(pending)",
          moves: [
            ["Queue", "get 0x9f…e1", "Status", "Confirming"],
            ["Queue", "get 0x9f…e1", "Status", "Confirmed"],
            ["Node", "nonce = 43", "Nonce 42", "Used"],
            ["Node", "eth_getLogs", "Status", "Executed"],
          ],
        },
        names: ["1 of 2", "2 of 2", "Used", "Executed"],
        steps: [
          ["Service", "One owner has signed. The signature is checked.", "Confirming"],
          ["Service", "A second one has: someone has to execute it.", "Confirmed"],
          ["Node", "The Safe is past the nonce of the transaction.", "eth_call"],
          ["Node", "Its logs say in which transaction this one ran.", "ExecutionSuccess"],
        ],
      },
      {
        label: "Replaced",
        summary: "Say that another transaction took the nonce, once it is sure.",
        demo: {
          api: "Safe.changes(pending)",
          moves: [
            ["Node", "nonce = 43", "Status", "NonceUsed"],
            ["Node", "eth_getLogs", "Logs", "3 of 3"],
            ["wait", "10 blocks", "Logs", "Settled"],
            ["store", "For good", "Status", "Replaced"],
          ],
        },
        names: ["Used", "Look", "Wait", "Replaced"],
        steps: [
          ["Node", "The Safe is past the nonce of the transaction.", "NonceUsed"],
          ["Node", "One log per nonce used, and none has this hash.", "eth_getLogs"],
          ["Program", "Ask again until the other one is 10 blocks deep.", "10 blocks"],
          ["Program", "It never will be executed: a program can send again.", "Replaced"],
        ],
      },
    ],
  },
  "reference/safe/info": {
    question: "How much of a Safe is read at once?",
    paths: [
      {
        label: "Read",
        summary: "One request gives all of it, at one block.",
        demo: {
          api: "Safe.info(safe)",
          moves: [
            ["pack", ["owners", "nonce", "5 more"], "Request", "eth_call"],
            ["Node", "eth_call", "Answers", "7"],
            ["decode", "7 answers", "Info", "2 of 3, #42"],
          ],
        },
        names: ["Pack", "Ask", "Decode"],
        steps: [
          ["Program", "Put seven reads of the Safe in one request.", "Batch the reads"],
          ["Node", "Answer all of them at the same block.", "eth_call"],
          ["Program", "Give the owners, the threshold, the nonce and the rest.", "Safe.Info"],
        ],
      },
      {
        label: "Change an owner",
        summary: "Find what comes before the owner, then call the Safe from itself.",
        demo: {
          api: "swapOwner(previous, old, by)",
          moves: [
            ["Node", "eth_call", "Owners", "alice, bob, carol"],
            ["select", ["alice", "bob"], "Before bob", "alice"],
            ["pack", ["alice", "bob", "dan"], "Call", "swapOwner"],
            ["sign", "0x51…c4", "Call", "1 of 2 signed"],
          ],
        },
        names: ["Read", "Previous", "Call", "Sign"],
        steps: [
          ["Node", "Read the owners, in the order the contract keeps them.", "Safe.info"],
          ["Program", "The contract asks for the owner before this one.", "Safe.previous"],
          ["Program", "Write the call, from the Safe to itself.", "Safe.Contract"],
          ["Signer", "The owners sign it as any other transaction.", "Tx.submit"],
        ],
      },
    ],
  },
  "reference/safe/message": {
    question: "How do two owners give one signature?",
    paths: [
      {
        label: "Two owners",
        summary: "Each signs the same message, and the Safe takes both as one.",
        demo: {
          api: "Safe.messageTypedData(…)",
          moves: [
            ["hash", ["message", "Safe"], "SafeMessage", "0x7b…c2"],
            ["sign", "alice", "Signature", "1 of 2"],
            ["sign", "bob", "Signature", "2 of 2"],
            ["pack", ["0x91…1c", "0x2a…1b"], "Signature", "130 bytes"],
            ["Node", "isValidSignature", "Checked", "true"],
          ],
        },
        names: ["Wrap", "Alice", "Bob", "Pack", "Verify"],
        steps: [
          ["Program", "Wrap the hash of the message in one of this Safe.", "SafeMessage"],
          ["Signer", "The first owner signs, where it is.", "Signer.signTypedData"],
          ["Signer", "The second owner signs the same.", "Signer.signTypedData"],
          ["Program", "Sort the signatures by owner, and join them.", "Safe.pack"],
          ["Node", "The contract of the Safe says that it is right.", "Signature.verifyMessage"],
        ],
      },
    ],
  },
  "reference/safe/deploy": {
    question: "How is an address known before the Safe is there?",
    paths: [
      {
        label: "Predict",
        summary: "Hash all the Safe is made of, and ask nothing.",
        demo: {
          api: "Safe.predict({ owners, threshold: 2 })",
          moves: [
            ["pack", ["3 owners", "2"], "Initializer", "setup(…)"],
            ["hash", ["setup(…)", "salt"], "Salt", "0x44…a0"],
            ["hash", ["factory", "0x44…a0", "code"], "Address", "0x5afe…5afe"],
          ],
        },
        names: ["Setup", "Salt", "Address"],
        steps: [
          ["Program", "Encode the first call of the Safe.", "setup"],
          ["Program", "Hash it with your salt.", "keccak256"],
          ["Program", "Hash the factory, the salt and the code: the address.", "CREATE2"],
        ],
      },
      {
        label: "Deploy",
        summary: "Put it on a chain, at that very address.",
        demo: {
          api: "Tx.send(yield* Safe.deploy(setup))",
          moves: [
            ["pack", ["singleton", "setup(…)", "salt"], "Call", "createProxyWithNonce"],
            ["Node", "createProxyWithNonce", "Receipt", "Success"],
            ["Node", "eth_getCode", "0x5afe…5afe", "A Safe"],
          ],
        },
        names: ["Call", "Send", "There"],
        steps: [
          ["Program", "Write the call to the factory of Safe.", "Safe.deploy"],
          ["Node", "Any account sends it, and pays the gas.", "eth_sendRawTransaction"],
          ["Node", "The Safe is at the address that was predicted.", "eth_getCode"],
        ],
      },
    ],
  },
  "reference/safe/queue": {
    question: "What is the service of a Safe asked?",
    paths: [
      {
        label: "First owner",
        summary: "Keep a transaction the service does not have.",
        demo: {
          api: "Safe.propose(signed)",
          moves: [
            ["pack", ["fields", "signature"], "Body", "JSON"],
            ["Queue", "POST", "Answer", "Kept"],
          ],
        },
        names: ["Write", "Post"],
        steps: [
          ["Program", "Write the fields and the signature.", "JSON"],
          ["Service", "Keep it. The owners see it in Safe{Wallet}.", "POST"],
        ],
      },
      {
        label: "Second owner",
        summary: "Add one signature to the transaction it has.",
        demo: {
          api: "Safe.propose(signed)",
          moves: [
            ["Queue", "POST", "Answer", "409", true],
            ["Queue", "GET 0x9f…e1", "Signed by", "alice"],
            ["select", ["alice", "bob"], "New", "bob"],
            ["Queue", "POST …/signatures", "Signed by", "alice, bob"],
          ],
        },
        names: ["Post", "Look", "Compare", "Add"],
        steps: [
          ["Service", "Say that it has this transaction already.", "409"],
          ["Service", "Give it, with the signatures it has.", "GET"],
          ["Program", "Find the signatures it lacks.", "Compare the owners"],
          ["Service", "Keep that one too.", "POST signatures"],
        ],
      },
      {
        label: "Too many requests",
        summary: "Wait for as long as the service asks, up to 30 seconds.",
        demo: {
          api: "Safe.waiting(safe)",
          moves: [
            ["Queue", "GET queue", "Answer", "429", true],
            ["wait", "3 seconds", "Limit", "Reset"],
            ["Queue", "GET queue", "Waiting", "2"],
          ],
        },
        names: ["Ask", "Wait", "Again"],
        steps: [
          ["Service", "Say in how many seconds it takes requests again.", "429"],
          [
            "Program",
            "Wait 3 seconds, as the service asked. More than 30 is a failure, with `retryAt`.",
            "Wait 3 s",
          ],
          ["Service", "Give what waits.", "GET"],
        ],
      },
    ],
  },
  "reference/safe/app/layer": {
    question: "How does a page find out that it is in a Safe?",
    paths: [
      {
        label: "In a Safe",
        summary: "Ask the page around for its Safe, and listen to that page alone.",
        demo: {
          api: "SafeApp.layer()",
          moves: [
            ["store", "asking", "Around", "asking"],
            ["Wallet", "getSafeInfo", "Safe", "0x5afe…5afe"],
            ["test", ["origin", "trusted"], "Origin", "Trusted"],
            ["store", "safe", "Around", "safe"],
          ],
        },
        names: ["Start", "Ask", "Check", "Keep"],
        steps: [
          ["Program", "Build the layer. Nothing waits for the answer.", "Around: asking"],
          ["Wallet", "Safe{Wallet} answers `getSafeInfo` with its Safe.", "getSafeInfo"],
          ["Service", "Check that the answer comes from a site in `origins`.", "Check origin"],
          [
            "Service",
            "Listen to that origin only, for as long as the page is open.",
            "Around: safe",
          ],
        ],
      },
      {
        label: "Somewhere else",
        summary: "Go on without a Safe when nobody says that there is one.",
        demo: {
          api: "SafeApp.layer({ timeout })",
          moves: [
            ["Wallet", "getSafeInfo", "Safe", "No answer", true],
            ["wait", "2 seconds", "Around", "other"],
            ["select", ["Safe", "browser"], "Wallets", "browser"],
          ],
        },
        names: ["Ask", "Give up", "Go on"],
        steps: [
          ["Wallet", "The site around the page is no Safe, and says nothing.", "getSafeInfo"],
          [
            "Service",
            "Stop waiting after 2 seconds, in a browser that does not say which site it is.",
            "Around: other",
          ],
          ["Program", "List the wallets of the browser, without the Safe.", "Wallets.browser"],
        ],
      },
    ],
  },
  "reference/safe/app/wallets": {
    question: "What becomes of a transaction submitted in a Safe?",
    paths: [
      {
        label: "Transaction",
        summary: "One owner submits, another executes, and the wait gives the receipt.",
        demo: {
          api: "Tx.submit → Tx.wait",
          moves: [
            ["Wallet", "sendTransactions", "Handle", "0x91…4e"],
            ["Wallet", "getTxBySafeTxHash", "Status", "1 of 2"],
            ["Wallet", "getTxBySafeTxHash", "Status", "Executed"],
            ["Node", "receipt 0x3c…07", "Receipt", "Success"],
          ],
        },
        names: ["Submit", "Wait", "Execute", "Receipt"],
        steps: [
          ["Wallet", "The first owner signs, and the app has a `Tx.Handle`.", "sendTransactions"],
          [
            "Wallet",
            "At each block, say where it stands: one owner is missing.",
            "getTxBySafeTxHash",
          ],
          [
            "Wallet",
            "The second owner has signed and executed it, in `0x3c…07`.",
            "getTxBySafeTxHash",
          ],
          ["Node", "Your node gives the receipt of that transaction.", "Read the receipt"],
        ],
      },
      {
        label: "Message",
        summary: "Wait for every owner a signature takes, then check it with the Safe.",
        demo: {
          api: "Signer.signMessage(text)",
          moves: [
            ["Wallet", "signMessage", "Message", "0x7b…c2"],
            ["wait", "second owner", "Signature", "0xe4…1b"],
            ["Node", "isValidSignature", "Checked", "true"],
          ],
        },
        names: ["Ask", "Complete", "Verify"],
        steps: [
          ["Wallet", "The first owner signs, and the window stays open.", "signMessage"],
          [
            "Wallet",
            "The second owner signs, and the signature is complete.",
            "Signature complete",
          ],
          ["Node", "`Signature.verifyMessage` asks the contract of the Safe.", "isValidSignature"],
        ],
      },
    ],
  },
  "reference/safe/app/info": {
    question: "Where do the facts about the Safe come from?",
    paths: [
      {
        label: "The Safe",
        summary: "Read the owners and the threshold, and whether this person can sign.",
        demo: {
          api: "SafeApp.info",
          moves: [
            ["wait", "handshake", "Around", "safe"],
            ["Wallet", "getSafeInfo", "Safe", "2 of 3"],
            ["test", ["readOnly", "false"], "Button", "Enabled"],
          ],
        },
        names: ["Wait", "Read", "Use"],
        steps: [
          ["Service", "Wait until the page around has said that it is a Safe.", "Handshake"],
          ["Wallet", "Answer `getSafeInfo`: three owners, and a threshold of 2.", "getSafeInfo"],
          ["Program", "Keep the button, since `readOnly` is false.", "readOnly: false"],
        ],
      },
      {
        label: "Its balances",
        summary: "Read what the Safe holds, with what it is worth in euros.",
        demo: {
          api: 'SafeApp.balances({ currency: "EUR" })',
          moves: [
            ["Wallet", "getSafeBalances(eur)", "Balances", "2 tokens"],
            ["decode", '"4120500000"', "Amount", "4120500000n"],
            ["store", "value", "Shown", "4120.5 EUR"],
          ],
        },
        names: ["Ask", "Decode", "Show"],
        steps: [
          ["Wallet", "Answer `getSafeBalances` from Safe's service.", "getSafeBalances"],
          ["Program", "Read each amount as a `bigint`, in the smallest unit.", "bigint"],
          [
            "Program",
            "Show each token with its `value`, the text Safe{Wallet} gives.",
            "Show the values",
          ],
        ],
      },
    ],
  },
  "reference/safe/app/status": {
    question: "How does a page follow the owners of a Safe?",
    paths: [
      {
        label: "Follow",
        summary: "Say who has signed until the transaction is executed.",
        demo: {
          api: "SafeApp.changes(pending)",
          moves: [
            ["Wallet", "getTxBySafeTxHash", "Status", "Confirming"],
            ["Wallet", "getTxBySafeTxHash", "Status", "Confirmed"],
            ["Wallet", "getTxBySafeTxHash", "Status", "Executed"],
            ["decode", "txHash", "Hash", "0x3c…07"],
          ],
        },
        names: ["1 of 2", "2 of 2", "Executed", "End"],
        steps: [
          ["Wallet", "One owner has signed, and `notYet` names the others.", "Confirming"],
          ["Wallet", "Five seconds or a day later, enough owners have signed.", "Confirmed"],
          ["Wallet", "An owner has executed it.", "Executed"],
          ["Program", "Link to `status.hash`. The stream ends here.", "Transaction hash"],
        ],
      },
      {
        label: "A bad moment",
        summary: "Ask again when Safe's service fails, and lose nothing.",
        demo: {
          api: "SafeApp.status(pending)",
          moves: [
            ["Wallet", "getTxBySafeTxHash", "Status", "Refused", true],
            ["wait", "0.5 seconds", "Next try", "1 of 4"],
            ["Wallet", "getTxBySafeTxHash", "Status", "Confirming"],
          ],
        },
        names: ["Ask", "Wait", "Again"],
        steps: [
          ["Wallet", 'Answer "Request failed": its service did not say.', "Request failed"],
          ["Program", "Wait before asking again: 0.5, 1, 2, then 4 seconds.", "Wait 0.5 s"],
          ["Wallet", "Say where the transaction stands.", "getTxBySafeTxHash"],
        ],
      },
      {
        label: "Another wallet",
        summary: "Say at once that the Safe did not send it.",
        demo: {
          api: "SafeApp.changes(pending)",
          moves: [
            ["Wallet", "getSafeInfo", "Safe", "0x5afe…"],
            ["test", ["0xf39F…", "0x5afe…"], "Sent by", "Another one", true],
          ],
        },
        names: ["Ask", "Compare"],
        steps: [
          ["Wallet", "Say which Safe is around the page.", "getSafeInfo"],
          ["Program", "MetaMask sent it: `Tx.wait` follows it.", 'SafeAppError "Outside"'],
        ],
      },
    ],
  },
  "reference/safe/app/signed-message": {
    question: "How is a signature found after the window was closed?",
    paths: [
      {
        label: "Complete",
        summary: "Find what the owners finished while the page was closed.",
        demo: {
          api: "SafeApp.signedMessage(text)",
          moves: [
            ["Wallet", "getSafeInfo", "Safe", "0x5afe…5afe"],
            ["hash", ["text", "Safe"], "Message", "0x7b…c2"],
            ["Wallet", "getOffChainSignature", "Signature", "0xe4…1b"],
          ],
        },
        names: ["Safe", "Hash", "Find"],
        steps: [
          ["Wallet", "Say which Safe it is, and on which chain.", "getSafeInfo"],
          ["Program", "Hash the text as the owners of this Safe signed it.", "SafeMessage"],
          ["Wallet", "Give the signature kept under that hash.", "getOffChainSignature"],
        ],
      },
      {
        label: "Not yet",
        summary: "Give none while an owner is missing.",
        demo: {
          api: "SafeApp.signedMessage(text)",
          moves: [
            ["Wallet", "getOffChainSignature", "Signature", "No answer", true],
            ["wait", "5 seconds", "Signature", "Option.none"],
            ["Wallet", "signMessage", "Prompt", "Open"],
          ],
        },
        names: ["Ask", "Wait", "Prompt"],
        steps: [
          ["Wallet", "Say nothing: the signature is not complete.", "getOffChainSignature"],
          ["Service", "Take the silence for a no after 5 seconds.", "Option.none"],
          ["Program", "Ask the owners with `Signer.signMessage`.", "signMessage"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
