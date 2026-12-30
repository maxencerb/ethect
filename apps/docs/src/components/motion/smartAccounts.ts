import type { Trace } from "./trace.ts";

// The bundler and the paymaster are the services of these scenes, and the owner signs.
export const smartAccounts = {
  "guides/smart-accounts": {
    question: "What happens when the person clicks Pay?",
    paths: [
      {
        label: "You pay",
        summary: "The service says that it pays, then the person confirms with a finger or a face.",
        demo: {
          api: "Tx.send → sponsored",
          moves: [
            ["pack", ["transfer"], "Operation", "1 call"],
            ["Paymaster", "Would you pay?", "Paymaster", "0x7777…b2c5"],
            ["Bundler", "Estimate the gas", "Operation", "Gas known"],
            ["Paymaster", "Sign that you pay", "Paymaster", "Signed"],
            ["sign", "0x77ab…03f1", "Signature", "0x2d…1c"],
            ["Bundler", "Send the operation", "Operation", "0x77ab…03f1"],
          ],
        },
        names: ["Calls", "Offer", "Gas", "Sponsor", "Owner", "Send"],
        steps: [
          ["Program", "Encode the transfer as a call of the account, which holds no ETH.", "Calls"],
          [
            "Service",
            "The paymaster gives fields as long as the real ones.",
            "pm_getPaymasterStubData",
          ],
          ["Service", "The bundler estimates the gas with those fields.", "Estimate the gas"],
          [
            "Service",
            "The paymaster signs the operation, with its gas and its fees.",
            "pm_getPaymasterData",
          ],
          ["Signer", "The passkey signs the whole, paymaster included.", "Owner's signature"],
          ["Service", "The bundler takes the operation.", "eth_sendUserOperation"],
        ],
      },
      {
        label: "The account pays",
        summary: "The transfer goes out as an operation, and a bundler puts it in a block.",
        demo: {
          api: "Tx.send → a smart account",
          moves: [
            ["pack", ["transfer"], "Operation", "1 call"],
            ["Bundler", "Estimate the gas", "Operation", "Gas known"],
            ["sign", "0x4c1e…a90b", "Signature", "0x91…1b"],
            ["Bundler", "Send the operation", "Operation", "0x4c1e…a90b"],
            ["Node", "Read the receipt", "Receipt", "Success"],
          ],
        },
        names: ["Calls", "Gas", "Owner", "Send", "Receipt"],
        steps: [
          ["Program", "Encode the transfer as a call of the account.", "Calls"],
          [
            "Service",
            "The bundler runs the operation and says how much gas it needs.",
            "Estimate the gas",
          ],
          ["Signer", "The owner signs the hash of the operation, once.", "Owner's signature"],
          [
            "Service",
            "The bundler checks the operation and puts it in a transaction.",
            "eth_sendUserOperation",
          ],
          [
            "Node",
            "Your node gives the receipt, cut to the logs of this operation.",
            "Read the receipt",
          ],
        ],
      },
      {
        label: "It cannot pay",
        summary: "An account without ETH is told how much it needs. Nothing is sent.",
        demo: {
          api: "Tx.send → SignerError",
          moves: [
            ["pack", ["transfer"], "Operation", "1 call"],
            ["Bundler", "Estimate the gas", "Operation", "AA21", true],
            ["test", ["0 ETH held", "0.000616 needed"], "Error", "CannotPay", true],
          ],
        },
        names: ["Calls", "Refused", "Message"],
        steps: [
          ["Program", "Encode the two calls as before.", "Calls"],
          ["Service", "The bundler refuses, with the code of the entry point.", "Estimate the gas"],
          [
            "Program",
            "Fail with a message that names the account, what it holds and what it needs.",
            "SignerError",
          ],
        ],
      },
    ],
  },
  "reference/erc4337/smart-account/signer": {
    question: "How does one send of a smart account go?",
    paths: [
      {
        label: "First operation",
        summary: "The account has an address and no code: its first operation deploys it.",
        demo: {
          api: "SmartAccount.signer → submit",
          moves: [
            ["Node", "eth_getCode", "Account", "No code"],
            ["pack", ["factory", "2 calls"], "Operation", "Nonce 0"],
            ["Bundler", "Estimate the gas", "Operation", "Gas known"],
            ["sign", "0xb7f0…12de", "Handle", "Signed"],
            ["Bundler", "Send the operation", "Handle", "0xb7f0…12de"],
          ],
        },
        names: ["Look", "Prepare", "Gas", "Sign", "Send"],
        steps: [
          ["Node", "Say that there is no contract at the address yet.", "eth_getCode"],
          ["Program", "Put the factory in the operation, beside the calls.", "Factory and calls"],
          [
            "Service",
            "Estimate with a signature that only has the right length.",
            "Estimate the gas",
          ],
          ["Signer", "The owner signs the hash of the operation.", "Owner's signature"],
          [
            "Service",
            "Take the operation. Its hash is the `id` of the handle.",
            "eth_sendUserOperation",
          ],
        ],
      },
      {
        label: "Two at once",
        summary:
          "The account is deployed already. Each operation has its own series of nonces: none waits.",
        demo: {
          api: "SmartAccount.signer → two sends",
          moves: [
            ["queue", ["send A", "send B"], "Nonces", "2 series"],
            ["Bundler", "A: key 0, nonce 7", "Bundler", "A taken"],
            ["Bundler", "B: key 1, nonce 0", "Bundler", "B taken"],
            ["Node", "Read B's receipt", "Receipts", "B done"],
            ["Node", "Read A's receipt", "Receipts", "A done"],
          ],
        },
        names: ["Series", "Send A", "Send B", "B lands", "A lands"],
        steps: [
          ["Program", "Give each operation the first free key.", "Free nonce keys"],
          ["Service", "Take the operation of key 0.", "eth_sendUserOperation"],
          ["Service", "Take the one of key 1, while the first waits.", "eth_sendUserOperation"],
          ["Node", "The second is in a block first.", "Read the receipt"],
          ["Node", "The first follows. Neither held the other.", "Read the receipt"],
        ],
      },
      {
        label: "No answer",
        summary: "The bundler took the operation and its answer was lost. Nobody signs again.",
        demo: {
          api: "SmartAccount.signer → the same bytes",
          moves: [
            ["sign", "0xb7f0…12de", "Handle", "Signed"],
            ["Bundler", "Send the operation", "Bundler", "No answer", true],
            ["Bundler", "Send the same bytes", "Bundler", "Already known"],
            ["store", "0xb7f0…12de", "Handle", "Pending"],
          ],
        },
        names: ["Sign", "Lost", "Again", "Handle"],
        steps: [
          ["Signer", "The owner signs the operation, once.", "Owner's signature"],
          ["Service", "The request is sent, and no answer comes.", "eth_sendUserOperation"],
          ["Service", "The same operation is given again: it is known.", "eth_sendUserOperation"],
          ["Program", "Give the handle, as if nothing happened.", "Tx.Handle"],
        ],
      },
    ],
  },
  "reference/erc4337/smart-account/nested": {
    question: "How is a signature good for one account alone?",
    paths: [
      {
        label: "Typed data",
        summary: "The order is signed inside a struct that names the account.",
        demo: {
          api: "nested(signer, domain).signTypedData(order)",
          moves: [
            ["pack", ["Order", "account"], "Struct", "TypedDataSign"],
            ["sign", "TypedDataSign", "Signature", "65 bytes"],
            ["pack", ["65 bytes", "the type of Order"], "Signature", "For the account"],
          ],
        },
        names: ["Wrap", "Sign", "Complete"],
        steps: [
          ["Program", "Put the order in a struct with the domain of the account.", "TypedDataSign"],
          ["Signer", "The owner signs it, for the domain of the app.", "signTypedData"],
          [
            "Program",
            "Add what the account needs to make the same hash again.",
            "Type of the order",
          ],
        ],
      },
      {
        label: "Message",
        summary: "The message is signed for the domain of the account.",
        demo: {
          api: "nested(signer, domain).signMessage(message)",
          moves: [
            ["pack", ["message", "account"], "Struct", "PersonalSign"],
            ["sign", "PersonalSign", "Signature", "For the account"],
          ],
        },
        names: ["Wrap", "Sign"],
        steps: [
          [
            "Program",
            "Put the message in a struct, for the domain of the account.",
            "PersonalSign",
          ],
          ["Signer", "The owner signs it as typed data.", "signTypedData"],
        ],
      },
    ],
  },
  "reference/erc4337/smart-account/simple7702": {
    question: "How does a key become a smart account?",
    paths: [
      {
        label: "First operation",
        summary: "The authorization goes with the calls, in one operation.",
        demo: {
          api: "SmartAccount.simple7702 → first send",
          moves: [
            ["Node", "eth_getCode", "Account", "No code"],
            ["Node", "eth_getTransactionCount", "Account", "Nonce 4"],
            ["sign", "0x5a02…77c3", "Signed", "Operation"],
            ["sign", ["Simple7702Account", "nonce 4"], "Signed", "Authorization"],
            ["Bundler", "Send the operation", "Account", "Upgraded"],
          ],
        },
        names: ["Look", "Nonce", "Sign", "Upgrade", "Send"],
        steps: [
          ["Node", "Say that the account runs no code.", "eth_getCode"],
          ["Node", "Give the nonce the authorization is for.", "eth_getTransactionCount"],
          ["Signer", "The key signs the operation, which names the contract.", "Operation"],
          ["Signer", "It signs that its account runs that contract.", "EIP-7702 authorization"],
          [
            "Service",
            "The bundler sends both in one transaction. The address is the same.",
            "eth_sendUserOperation",
          ],
        ],
      },
      {
        label: "Later",
        summary: "The account runs the contract already: one signature is enough.",
        demo: {
          api: "SmartAccount.simple7702 → next send",
          moves: [
            ["Node", "eth_getCode", "Account", "0xef0100…"],
            ["sign", "0x91d4…e07a", "Signed", "Operation"],
            ["Bundler", "Send the operation", "Account", "Done"],
          ],
        },
        names: ["Look", "Sign", "Send"],
        steps: [
          ["Node", "Say which contract the account runs: the right one.", "eth_getCode"],
          ["Signer", "The key signs the operation, and no authorization.", "Operation"],
          ["Service", "The bundler takes it.", "eth_sendUserOperation"],
        ],
      },
      {
        label: "Another contract",
        summary: "An account upgraded by somebody else is left as it is.",
        demo: {
          api: "SmartAccount.simple7702 → refused",
          moves: [
            ["Node", "eth_getCode", "Account", "0xef0100…"],
            ["test", ["another contract", "Simple7702"], "Error", "Deployment", true],
          ],
        },
        names: ["Look", "Refuse"],
        steps: [
          ["Node", "Say which contract the account runs.", "eth_getCode"],
          ["Program", "Fail before anybody signs, and name that contract.", "Refused"],
        ],
      },
    ],
  },
  "reference/erc4337/bundler": {
    question: "How does the program know what the bundler takes?",
    paths: [
      {
        label: "Alto",
        summary: "The bundler has the first method, and is asked for nothing else.",
        demo: {
          api: "Bundler.layer → fees",
          moves: [
            ["Bundler", "eth_chainId", "Chain", "8453"],
            ["Bundler", "pimlico_getUser…GasPrice", "Fees", "slow, standard, fast"],
            ["select", ["slow", "standard", "fast"], "Fees", "fast"],
          ],
        },
        names: ["Chain", "Ask", "Pick"],
        steps: [
          ["Service", "Say which chain it serves, once.", "eth_chainId"],
          ["Service", "Give its three prices.", "pimlico_…GasPrice"],
          ["Program", "Take `fast`, which holds when the base fee rises.", "maxFeePerGas"],
        ],
      },
      {
        label: "Another bundler",
        summary: "It has neither method, so the node says what a transaction would pay.",
        demo: {
          api: "Bundler.layer → node fees",
          moves: [
            ["Bundler", "pimlico_getUser…GasPrice", "Fees", "No method", true],
            ["Bundler", "rundler_getUser…GasPrice", "Fees", "No method", true],
            ["Node", "eth_getBlockByNumber", "Fees", "2 × base + tip"],
          ],
        },
        names: ["First", "Second", "Node"],
        steps: [
          [
            "Service",
            "Answer that the method does not exist. It is not asked again.",
            "pimlico_…GasPrice",
          ],
          ["Service", "The same for the second.", "rundler_…GasPrice"],
          ["Node", "Give the base fee and a tip, as for a transaction.", "eth_getBlockByNumber"],
        ],
      },
    ],
  },
  "reference/erc4337/paymaster": {
    question: "When does the service say that it pays?",
    paths: [
      {
        label: "It pays",
        summary: "The service is asked before the gas is known, and after.",
        demo: {
          api: "SmartAccount.sponsored → Paymaster",
          moves: [
            ["Paymaster", "Stub, for the gas", "Paymaster", "0x7777…b2c5"],
            ["Bundler", "Estimate the gas", "Gas", "Known"],
            ["Paymaster", "Gas and fees", "Paymaster", "Signed"],
            ["sign", "0x77ab…03f1", "Operation", "Ready"],
          ],
        },
        names: ["Stub", "Gas", "Data", "Owner"],
        steps: [
          ["Service", "Give fields as long as the real ones.", "pm_getPaymasterStubData"],
          ["Service", "Estimate the gas with them.", "Estimate the gas"],
          ["Service", "Sign the operation, gas and fees included.", "pm_getPaymasterData"],
          ["Signer", "The owner signs last. Nothing changes after.", "Owner's signature"],
        ],
      },
      {
        label: "It does not",
        summary: "The policy of the service says no, before the person is asked anything.",
        demo: {
          api: "SmartAccount.sponsored → refused",
          moves: [
            ["Paymaster", "Stub, for the gas", "Paymaster", "Policy: no", true],
            ["pack", ["reason", "its words"], "Error", "Paymaster", true],
          ],
        },
        names: ["Ask", "Refuse"],
        steps: [
          ["Service", "Answer that the operation is not sponsored.", "pm_getPaymasterStubData"],
          ["Program", "Fail with reason `Paymaster` and the words of the service.", "Refused"],
        ],
      },
    ],
  },
  "reference/erc4337/passkey": {
    question: "What does the device do, and what does the page see?",
    paths: [
      {
        label: "Sign up",
        summary: "The device makes a key. The page is given the public half, once.",
        demo: {
          api: "Passkey.create → Credential",
          moves: [
            ["Device", "Make a passkey", "Passkey", "0x8b3d…41aa"],
            ["store", ["id", "public key"], "Stored", "Credential"],
            ["hash", "0x8b3d…41aa", "Account", "0x3f5c…90de"],
          ],
        },
        names: ["Create", "Store", "Address"],
        steps: [
          ["Signer", "The person agrees, and the device makes a key.", "credentials.create"],
          ["Program", "Keep the id and the public key. Neither is secret.", "Credential"],
          ["Program", "Find the address of the account from the public key.", "coinbasePasskey"],
        ],
      },
      {
        label: "Come back",
        summary: "The browser says which passkey it is. Your server has the rest.",
        demo: {
          api: "Passkey.pick → id",
          moves: [
            ["Device", "Which passkey?", "Passkey", "tWqL…"],
            ["Server", "find tWqL…", "Credential", "0x8b3d…41aa"],
          ],
        },
        names: ["Pick", "Find"],
        steps: [
          ["Signer", "The person picks one of their passkeys.", "credentials.get"],
          ["Program", "Ask your server for its public key, by its id.", "Credential"],
        ],
      },
      {
        label: "Sign",
        summary: "The hash of an operation is signed inside a JSON of the browser.",
        demo: {
          api: "Passkey.sign → Assertion",
          moves: [
            ["hash", "2 calls", "Challenge", "0x4c1e…a90b"],
            ["Device", "Sign the challenge", "Assertion", "r, s"],
            ["pack", ["client data", "r", "s"], "Assertion", "Encoded"],
          ],
        },
        names: ["Hash", "Dialog", "Encode"],
        steps: [
          ["Program", "Hash the operation: it is the challenge.", "Challenge"],
          ["Signer", "The person shows a finger or a face.", "credentials.get"],
          ["Program", "Write the assertion as the contract reads it.", "Signature"],
        ],
      },
    ],
  },
  "reference/erc4337/user-operation/prepare": {
    question: "What does each of the three steps do?",
    paths: [
      {
        label: "In three steps",
        summary: "Prepare, show the cost, then sign and send.",
        demo: {
          api: "UserOperation.prepare → sign → send",
          moves: [
            ["Node", "The next nonce", "Operation", "Nonce 7"],
            ["Bundler", "Estimate the gas", "Operation", "Gas known"],
            ["test", ["318,000 gas", "0.2 gwei"], "Most", "0.0000636 ETH"],
            ["sign", "0xb7f0…12de", "Signature", "0x91…1b"],
            ["Bundler", "Send the operation", "Operation", "0xb7f0…12de"],
          ],
        },
        names: ["Nonce", "Gas", "Cost", "Sign", "Send"],
        steps: [
          ["Node", "Give the next nonce of the account.", "getNonce"],
          ["Service", "Run the calls and give the three limits.", "Estimate the gas"],
          ["Program", "Show the most it can cost. Nobody has signed yet.", "Limits × fee"],
          ["Signer", "The owner signs the hash.", "UserOperation.sign"],
          ["Service", "Take the operation and answer its hash.", "eth_sendUserOperation"],
        ],
      },
      {
        label: "A call reverts",
        summary: "The estimate runs the calls, so a revert is found before the signature.",
        demo: {
          api: "UserOperation.prepare → Reverted",
          moves: [
            ["Node", "The next nonce", "Operation", "Nonce 7"],
            ["Bundler", "Estimate the gas", "Operation", "Reverted", true],
            ["decode", "0xe450d38c…", "Error", "Revert data", true],
          ],
        },
        names: ["Nonce", "Estimate", "Fail"],
        steps: [
          ["Node", "Give the next nonce of the account.", "getNonce"],
          ["Service", "Run the calls: one reverts.", "Estimate the gas"],
          ["Program", "Fail with the data the contract gave.", "Estimate.Reverted"],
        ],
      },
    ],
  },
  "reference/testing/test-paymaster": {
    question: "Who pays for the gas in a test?",
    paths: [
      {
        label: "It pays",
        summary: "A contract on the anvil of the test pays for the operation.",
        demo: {
          api: "TestPaymaster.layer()",
          moves: [
            ["Anvil", "anvil_setCode", "Paymaster", "0x7e57…ba5e"],
            ["Anvil", "depositTo", "Paymaster", "10 ETH"],
            ["Paymaster", "approve", "Operation", "Paid for"],
          ],
        },
        names: ["Contract", "Deposit", "Pay"],
        steps: [
          ["Node", "Put the contract on the chain, for the first operation.", "anvil_setCode"],
          ["Node", "Leave ether for it in the entry point.", "eth_sendTransactionSync"],
          ["Service", "`approve` says yes: the operation names the contract.", "Pay"],
        ],
      },
      {
        label: "It refuses",
        summary: "The test says no, as a service would. Nobody signs.",
        demo: {
          api: "TestPaymaster.layer({ approve: () => false })",
          moves: [
            ["Paymaster", "approve", "Operation", "Refused", true],
            ["test", "The answer", "Error", "Paymaster", true],
          ],
        },
        names: ["Refuse", "Fail"],
        steps: [
          ["Service", "`approve` says no.", "Refuse"],
          [
            "Program",
            "The send fails: nobody signed, and nothing was sent.",
            "UserOperation.Refused",
          ],
        ],
      },
    ],
  },
  "reference/testing/test-bundler": {
    question: "What runs an operation in a test?",
    paths: [
      {
        label: "At once",
        summary: "Each operation becomes a transaction of the anvil of the test.",
        demo: {
          api: "TestBundler.layer()",
          moves: [
            ["Anvil", "eth_simulateV1", "Operation", "Gas known"],
            ["Anvil", "eth_call handleOps", "Operation", "Accepted"],
            ["Anvil", "eth_sendTransaction", "Block", "Mined"],
          ],
        },
        names: ["Estimate", "Check", "Send"],
        steps: [
          ["Node", "Run the deployment, the check and the calls.", "eth_simulateV1"],
          ["Node", "Run `handleOps` without sending it: nothing is refused.", "eth_call"],
          ["Node", "Send it from an account of anvil.", "eth_sendTransaction"],
        ],
      },
      {
        label: "Manual",
        summary: "Operations wait until the test sends them, in one transaction.",
        demo: {
          api: "TestBundler.layer({ manual: true })",
          moves: [
            ["queue", "operation A", "Kept", "A"],
            ["queue", "operation B", "Kept", "A and B"],
            ["Anvil", "eth_sendTransaction", "Block", "A and B"],
          ],
        },
        names: ["Keep A", "Keep B", "Bundle"],
        steps: [
          ["Service", "Keep the first operation: it is pending.", "eth_sendUserOperation"],
          ["Service", "Keep the second beside it.", "eth_sendUserOperation"],
          ["Node", "`TestBundler.bundle` sends both in one transaction.", "eth_sendTransaction"],
        ],
      },
      {
        label: "Refused",
        summary: "The real entry point says no, with its code.",
        demo: {
          api: "TestBundler.layer() → AA24",
          moves: [
            ["sign", "with another key", "Signature", "0x07…1b"],
            ["Anvil", "eth_call handleOps", "Error", "AA24", true],
          ],
        },
        names: ["Sign", "Check"],
        steps: [
          ["Signer", "A key that is no owner signs the operation.", "Wrong owner"],
          ["Node", "The entry point refuses it: nothing is sent.", "eth_call"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
