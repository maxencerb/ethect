import type { Trace } from "./trace.ts";

export const bridges = {
  "guides/bridge": {
    question: "Which chain does each step talk to?",
    paths: [
      {
        label: "Deposit",
        summary: "Send ether on Ethereum, then find the same deposit on Base.",
        demo: {
          api: "Deposit.ether → Deposit.wait",
          moves: [
            ["Mainnet", "0.01 ETH → bridge", "Deposit", "5 deep"],
            ["hash", ["log 274", "0.01 ETH"], "On Base", "0xea49…21a4"],
            ["Base", "0xea49…21a4", "Deposit", "null"],
            ["chain", ["+1 min", "+2 min", "+3 min"], "Time", "+3 min"],
            ["Base", "0xea49…21a4", "Deposit", "Arrived"],
          ],
        },
        names: ["Send", "Hash", "Ask", "Wait", "Arrived"],
        steps: [
          [
            "Node",
            "Ethereum includes the transaction that gives the ether to the bridge of Base.",
            "depositTransaction",
          ],
          [
            "Program",
            "Compute the hash the deposit has on Base from its log. No node is asked.",
            "Deposit.of(base, sent)",
          ],
          ["Node", "The node of Base does not know that hash yet.", "No receipt yet"],
          [
            "Program",
            "Wait at each new block of Base: the chain has to include the deposit.",
            "Deposit.wait",
          ],
          ["Node", "The node of Base gives the receipt of the deposit.", "Receipt on Base"],
        ],
      },
      {
        label: "Withdrawal",
        summary: "Burn ether on Base, prove it on Ethereum, then come back to finalise it.",
        demo: {
          api: "Withdrawal.ether → prove → finalize",
          moves: [
            ["Base", "burn 0.01 ETH", "Status", "Started"],
            ["Mainnet", "status", "Status", "ReadyToProve"],
            ["Base", "eth_getProof", "Proof", "8 nodes"],
            ["Mainnet", "proof", "Status", "ChallengePeriod"],
            ["chain", ["day 1", "…", "day 5"], "Day", "day 5"],
            ["Mainnet", "finalize", "Status", "Finalized"],
          ],
        },
        names: ["Start", "Status", "Proof", "Prove", "Wait", "Finalise"],
        steps: [
          ["Node", "Base burns the ether and writes the withdrawal down.", "initiateWithdrawal"],
          ["Node", "Within the hour, Ethereum has a claim that covers it.", "Withdrawal.status"],
          [
            "Node",
            "The node of Base proves that the withdrawal is in the state that is claimed.",
            "Withdrawal.prove",
          ],
          ["Node", "Ethereum checks the proof and keeps it.", "proveWithdrawal…"],
          ["Program", "Come back when `until` says.", "status.until"],
          ["Node", "Ethereum calls the owner with the ether.", "Withdrawal.finalize"],
        ],
      },
      {
        label: "False claim",
        summary: "Leave a claim that does not agree with the node of Base, and use the next one.",
        demo: {
          api: "Withdrawal.prove(withdrawal, games)",
          moves: [
            ["Base", "state at 74,391,000", "State", "0x5c1e…9a02"],
            ["test", ["0xdead…beef", "0x5c1e…9a02"], "Claim", "Other state", true],
            ["Base", "state at 74,397,000", "State", "0x83b7…41fd"],
            ["test", ["0x83b7…41fd", "0x83b7…41fd"], "Claim", "Agrees"],
          ],
        },
        names: ["Read", "Compare", "Next", "Agree"],
        steps: [
          [
            "Node",
            "Give the state of Base at the block of the first claim.",
            "eth_getBlockByNumber",
          ],
          ["Program", "The first claim says another state: it is false.", "Skip the claim"],
          ["Node", "Give the state at the block of the next claim.", "eth_getBlockByNumber"],
          ["Program", "This claim agrees: the proof is built for it.", "Use the claim"],
        ],
      },
    ],
  },
  "reference/op-stack/deposit": {
    question: "How is a deposit found on the L2?",
    paths: [
      {
        label: "Ether",
        summary: "Follow a deposit of ether from its log on Ethereum to its receipt on Base.",
        demo: {
          api: "Deposit.of(base, receipt)",
          moves: [
            ["decode", "log 274", "Deposit", "0.01 ETH"],
            ["pack", ["0x7e", "source", "0.01 ETH"], "Bytes", "0x7ef8…"],
            ["hash", ["0x7ef8…"], "On Base", "0xea49…21a4"],
            ["Base", "0xea49…21a4", "Deposit", "Arrived"],
          ],
        },
        names: ["Log", "Write", "Hash", "Receipt"],
        steps: [
          ["Program", "Read the event of the portal in the receipt.", "TransactionDeposited"],
          [
            "Program",
            "Write the transaction Base makes of it, of type `0x7e`.",
            "Deposit transaction",
          ],
          ["Program", "Hash its bytes: this is its hash on Base.", "keccak256"],
          ["Node", "Give the receipt of that hash, on Base.", "Receipt on Base"],
        ],
      },
      {
        label: "Token",
        summary: "Allow the bridge of Base to take a token, then deposit it.",
        demo: {
          api: "Tx.send([approve, Deposit.erc20])",
          moves: [
            ["pack", ["approve 5", "bridge 5"], "Calls", "2"],
            ["Mainnet", "approve 5", "Bridge", "May take 5"],
            ["Mainnet", "bridgeERC20To", "Bridge", "Holds 5"],
            ["Base", "0x31d0…7c55", "On Base", "5 minted"],
          ],
        },
        names: ["Calls", "Allow", "Deposit", "Mint"],
        steps: [
          ["Program", "Put the allowance and the deposit in one send.", "approve, deposit"],
          ["Node", "Ethereum lets the bridge take 5 tokens.", "approve"],
          ["Node", "The bridge takes them, and tells the portal.", "bridgeERC20To"],
          ["Node", "On Base, the bridge mints 5 of its own token.", "Deposit.wait"],
        ],
      },
      {
        label: "Too little gas",
        summary: "Read the error of the portal when the gas bought for the L2 is too low.",
        demo: {
          api: "Deposit.ether(base, { gas: 20_000n })",
          moves: [
            ["Mainnet", "gas 20,000", "Revert", "0x70c8bdbd", true],
            ["decode", "0x70c8bdbd", "Reason", "GasLimitTooLow", true],
          ],
        },
        names: ["Try", "Reason"],
        steps: [
          ["Node", "The portal reverts: a deposit needs 21,000 at least.", "eth_estimateGas"],
          [
            "Program",
            "Fail with `TxReverted`, whose reason is `OptimismPortal_GasLimitTooLow`.",
            "TxReverted",
          ],
        ],
      },
    ],
  },
  "reference/op-stack/withdrawal": {
    question: "What does the first transaction leave for the later ones?",
    paths: [
      {
        label: "Ether",
        summary: "Start a withdrawal on Base and keep it as text.",
        demo: {
          api: "Withdrawal.of(base, receipt)",
          moves: [
            ["Base", "burn 0.01 ETH", "Receipt", "In block"],
            ["decode", "MessagePassed", "Withdrawal", "0x9bfa…c410"],
            ["store", "0x9bfa…c410", "Kept", "as text"],
          ],
        },
        names: ["Start", "Read", "Keep"],
        steps: [
          ["Node", "Base burns the ether and emits `MessagePassed`.", "initiateWithdrawal"],
          ["Program", "Read the withdrawal in the logs of the receipt.", "Withdrawal.of"],
          ["Program", "Write it as text, for the days to come.", "Withdrawal.toJson"],
        ],
      },
      {
        label: "The end",
        summary: "Build the last call from what was kept, and give the ether to its owner.",
        demo: {
          api: "Withdrawal.finalize(withdrawal, proof)",
          moves: [
            ["decode", "as text", "Withdrawal", "0x9bfa…c410"],
            ["pack", ["0x9bfa…c410", "submitter"], "Call", "finalize"],
            ["Mainnet", "finalize", "Call", "In block"],
          ],
        },
        names: ["Read", "Build", "Send"],
        steps: [
          ["Program", "Read the withdrawal back.", "Withdrawal.fromJson"],
          [
            "Program",
            "Name the account whose proof is used. No node is asked.",
            "Withdrawal.finalize",
          ],
          ["Node", "The portal calls the target with the ether.", "Portal → target"],
        ],
      },
    ],
  },
  "reference/op-stack/withdrawal/status": {
    question: "What do the contracts on Ethereum say of a withdrawal?",
    paths: [
      {
        label: "Can be proved",
        summary: "Find the claims that cover a withdrawal nobody proved.",
        demo: {
          api: "Withdrawal.status(withdrawal)",
          moves: [
            ["Mainnet", "portal: 8 reads", "Portal", "0 proofs"],
            ["Mainnet", "last 20 games", "Claims", "3 cover it"],
            ["Mainnet", "are they sound?", "Claims", "2 sound"],
            ["store", "2 sound", "Status", "ReadyToProve"],
          ],
        },
        names: ["Portal", "Games", "Sound", "Answer"],
        steps: [
          [
            "Node",
            "One request reads whether it is finalised, the delays and the number of proofs.",
            "8 reads, one eth_call",
          ],
          ["Node", "Read the last twenty claims, and the block each is about.", "findLatestGames"],
          [
            "Node",
            "Drop the claims that are blacklisted, retired or proved false.",
            "AnchorStateRegistry",
          ],
          ["Program", "Give the games, the one that ends first in front.", "ReadyToProve"],
        ],
      },
      {
        label: "Has to wait",
        summary: "Read when a proof can be used, from the proof and from its claim.",
        demo: {
          api: "Withdrawal.status(withdrawal)",
          moves: [
            ["Mainnet", "portal: 8 reads", "Portal", "1 proof"],
            ["Mainnet", "checkWithdrawal", "Portal", "Not yet", true],
            ["pack", ["proof + 1 day", "claim + 5 days"], "Until", "29 Dec 01:12"],
          ],
        },
        names: ["Portal", "Check", "Until"],
        steps: [
          ["Node", "The portal has one proof of it.", "numProofSubmitters"],
          ["Node", "The portal does not take that proof yet.", "checkWithdrawal"],
          [
            "Program",
            "Both the proof and its claim have to be old enough: the later of the two is `until`.",
            "ChallengePeriod",
          ],
        ],
      },
      {
        label: "Finished",
        summary: "Stop after one request when the withdrawal is over.",
        demo: {
          api: "Withdrawal.status(withdrawal)",
          moves: [
            ["Mainnet", "portal: 8 reads", "Finalised", "Yes"],
            ["store", "Yes", "Status", "Finalized"],
          ],
        },
        names: ["Portal", "Answer"],
        steps: [
          ["Node", "The portal says that it was finalised.", "finalizedWithdrawals"],
          ["Program", "Give the status. Nothing else is asked.", "Finalized"],
        ],
      },
    ],
  },
  "reference/op-stack/withdrawal/prove": {
    question: "How does the proof show that the withdrawal is on the L2?",
    paths: [
      {
        label: "About a block",
        summary: "Prove a withdrawal of Base with a claim about one of its blocks.",
        demo: {
          api: "Withdrawal.prove(withdrawal, games)",
          moves: [
            ["Base", "block 74,397,000", "State", "0x83b7…41fd"],
            ["Base", "eth_getProof", "Proof", "8 nodes"],
            ["test", ["0x83b7…41fd", "0x83b7…41fd"], "Claim", "Agrees"],
            ["pack", ["game 29,271", "8 nodes"], "Proof", "Call to send"],
          ],
        },
        names: ["Block", "Proof", "Compare", "Call"],
        steps: [
          ["Node", "Give the block the claim is about.", "eth_getBlockByNumber"],
          ["Node", "Prove the slot where Base keeps the withdrawal.", "eth_getProof"],
          ["Program", "Hash the state and compare it with the claim.", "State against claim"],
          ["Program", "Give the call to send on Ethereum.", "proveWithdrawal…"],
        ],
      },
      {
        label: "About a time",
        summary: "Find the block of a claim that names a time, as on OP Mainnet.",
        demo: {
          api: "Withdrawal.prove(withdrawal, games)",
          moves: [
            ["decode", "super game", "Claim", "at 01:59:59"],
            ["Node", "blocks near then", "Block", "161,239,411"],
            ["Node", "eth_getProof", "Proof", "8 nodes"],
            ["test", ["0x4c02…d7e8", "0x4c02…d7e8"], "Claim", "Agrees"],
            ["pack", ["game 228", "8 nodes"], "Proof", "Call to send"],
          ],
        },
        names: ["Time", "Block", "Proof", "Compare", "Call"],
        steps: [
          ["Program", "The claim is about several chains at one time.", "Claim about a time"],
          ["Node", "Find the last block of OP Mainnet at that time.", "eth_getBlockByNumber"],
          ["Node", "Prove the slot of the withdrawal in that block.", "eth_getProof"],
          ["Program", "Hash the state and compare it with the claim.", "State against claim"],
          ["Program", "Give the call to send on Ethereum.", "proveWithdrawal…"],
        ],
      },
      {
        label: "No claim agrees",
        summary: "Fail when every claim is of another state than the one of the node.",
        demo: {
          api: "Withdrawal.prove(withdrawal, games)",
          moves: [
            ["Base", "block 74,397,000", "State", "0x83b7…41fd"],
            ["test", ["0xdead…beef", "0x83b7…41fd"], "Claim", "Other state", true],
            ["store", "Other state", "Error", "NoGame", true],
          ],
        },
        names: ["Block", "Compare", "Fail"],
        steps: [
          ["Node", "Give the block the only claim is about.", "eth_getBlockByNumber"],
          ["Program", "The claim is of another state.", "State against claim"],
          ["Program", "Fail with `WithdrawalNoGame`: a newer claim will come.", "WithdrawalNoGame"],
        ],
      },
    ],
  },
  "reference/op-stack/fee": {
    question: "What does a transfer cost on Base, beside its gas?",
    paths: [
      {
        label: "Before",
        summary: "Ask for the gas and the prices, then for the fee of the exact bytes.",
        demo: {
          api: "Fee.estimate(transfer, { from })",
          moves: [
            ["Base", "gas, nonce, price", "Gas", "45,000"],
            ["pack", ["nonce 7", "45,000", "transfer"], "Bytes", "118 bytes"],
            ["Base", "getL1Fee(bytes)", "Fee", "l1 + operator"],
            ["pack", ["execution", "l1", "operator"], "Fee", "total"],
          ],
        },
        names: ["Ask", "Write", "Oracle", "Add"],
        steps: [
          [
            "Node",
            "Give the gas, the nonce and the price, asked for together.",
            "eth_estimateGas…",
          ],
          ["Program", "Write the bytes the account would sign.", "Transaction.serialize"],
          ["Node", "The oracle says what publishing those bytes costs.", "GasPriceOracle"],
          ["Program", "Add the three parts up.", "Fee.Estimate"],
        ],
      },
      {
        label: "After",
        summary: "Read the parts in the receipt, with no request.",
        demo: {
          api: "Fee.paid(receipt)",
          moves: [
            ["pack", ["gasUsed", "price"], "Fee", "execution"],
            ["decode", "l1Fee", "Fee", "l1"],
            ["pack", ["execution", "l1", "operator"], "Fee", "total"],
          ],
        },
        names: ["Gas", "Bytes", "Add"],
        steps: [
          ["Program", "Multiply the gas used by its price.", "gasUsed × price"],
          ["Program", "Read what the bytes cost on Ethereum.", "receipt.l1Fee"],
          ["Program", "Add the three parts up.", "Fee.Fee"],
        ],
      },
    ],
  },
  "reference/op-stack/optimism-portal": {
    question: "Who asks the portal, and what for?",
    paths: [
      {
        label: "Read it",
        summary: "Read two settings of the portal of Base in one request.",
        demo: {
          api: "OptimismPortal(base.opStack.portal)",
          moves: [
            ["pack", ["paused()", "delay()"], "Calls", "2"],
            ["Mainnet", "eth_call", "Answer", "false · 86400"],
            ["decode", "false · 86400", "Answer", "Open, 24 h"],
          ],
        },
        names: ["Merge", "Ask", "Read"],
        steps: [
          ["Program", "Put the two reads in one request.", "Call.all"],
          ["Node", "Ethereum answers for both, at one block.", "Multicall3"],
          ["Program", "Decode each answer with its function.", "paused, seconds"],
        ],
      },
      {
        label: "Too early",
        summary: "Read the reason when a withdrawal is finalised before its time.",
        demo: {
          api: "Tx.send(Withdrawal.finalize(…))",
          moves: [
            ["Mainnet", "finalize", "Portal", "Reverts", true],
            ["decode", "Reverts", "Reason", "TooRecent", true],
          ],
        },
        names: ["Try", "Reason"],
        steps: [
          ["Node", "The portal reverts: the proof is too recent.", "eth_estimateGas"],
          [
            "Program",
            "Fail with `TxReverted`, whose reason is `OptimismPortal_ProofNotOldEnough`.",
            "TxReverted",
          ],
        ],
      },
    ],
  },
  "reference/op-stack/gas-price-oracle": {
    question: "How many requests do the fees and a balance take?",
    paths: [
      {
        label: "One request",
        summary: "Read two fees and a balance of Base together.",
        demo: {
          api: "Call.all({ l1, operator, balance })",
          moves: [
            ["pack", ["getL1Fee", "getOperatorFee", "balanceOf"], "Calls", "3"],
            ["Base", "eth_call", "Answers", "3 results"],
            ["decode", "3 results", "Answers", "3 values"],
          ],
        },
        names: ["Merge", "Ask", "Read"],
        steps: [
          ["Program", "Put the three reads in one request.", "Call.all"],
          ["Node", "Base answers for the three, at one block.", "Multicall3"],
          ["Program", "Decode each answer with its function.", "{ l1, operator, … }"],
        ],
      },
    ],
  },
  "reference/op-stack/mintable-erc20": {
    question: "Which token of Ethereum does this one stand for?",
    paths: [
      {
        label: "First read",
        summary: "Ask cbETH on Base for its token on Ethereum, and keep the answer.",
        demo: {
          api: "MintableErc20(CBETH).remoteToken()",
          moves: [
            ["Base", "remoteToken()", "Token", "0xbe98…9704"],
            ["store", "0xbe98…9704", "Kept", "For good"],
          ],
        },
        names: ["Ask", "Keep"],
        steps: [
          ["Node", "The token on Base names cbETH on Ethereum.", "eth_call"],
          ["Program", "Keep the answer: it never changes.", "timeToLive: Infinity"],
        ],
      },
      {
        label: "Later",
        summary: "Read it again with no request.",
        demo: {
          api: "MintableErc20(CBETH).remoteToken()",
          moves: [
            ["test", ["Kept", "0xbe98…9704"], "Kept", "Found"],
            ["store", "0xbe98…9704", "Token", "0xbe98…9704"],
          ],
        },
        names: ["Look", "Return"],
        steps: [
          ["Program", "The answer is in the memory of the reads.", "Call.caching"],
          ["Program", "Give it. No node is asked.", "No request"],
        ],
      },
    ],
  },
} satisfies Record<string, Trace>;
