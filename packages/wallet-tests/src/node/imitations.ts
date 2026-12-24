/**
 * The wallets of `@ethect/core/testing`: what an app is tested with, held here to the real ones.
 */
import { TestWallet } from "@ethect/core/testing";
import { ambire } from "../extension/wallets/ambire.ts";
import { metamask } from "../extension/wallets/metamask.ts";
import { rabby } from "../extension/wallets/rabby.ts";
import { rainbow } from "../extension/wallets/rainbow.ts";
import { of, type Differences } from "../suite/expected.ts";
import type { FactsOf } from "../suite/scenarios.ts";
import { type NodeWallet, testWallet } from "./Wallet.ts";

/** It sends what reverts, for a test to see an app face it. */
export const sends: Differences = {
  transaction: {
    because: "It sends a transaction that reverts, where the wallet does not let its user sign it.",
    facts: { reverts: "TxReverted ERC20InsufficientBalance" },
  },
  batchReverts: {
    because: "It sends a batch that reverts, where the wallet does not let its user sign it.",
    facts: { ended: "TxReverted ERC4626ExceededMaxDeposit" },
  },
};

/** The answers to a batch, with the hash of its transaction for an id. */
const hashes = (real: Differences) => {
  const { sendCalls, callsStatus } = of(real, "answers") as FactsOf<"answers">;
  const written = (shape: string) => shape.replace(/\bid: hex/, "id: 32 bytes");
  return { sendCalls: written(sendCalls), callsStatus: written(callsStatus) };
};
const HASH = "The id of a batch is the hash of its transaction.";

const { profiles } = TestWallet;

export const imitations = {
  standard: {
    name: "TestWallet",
    make: (given) => testWallet(given, {}),
    real: {},
    differs: { answers: { because: HASH, facts: hashes({}) } },
  },
  ambire: {
    name: "TestWallet, like Ambire",
    make: (given) => testWallet(given, { like: profiles.ambire }),
    real: ambire.differs,
    differs: sends,
  },
  metamask: {
    name: "TestWallet, like MetaMask",
    make: (given) =>
      testWallet(given, { like: { ...profiles.metamask, eip7702: [8453] }, atomic: "ready" }),
    real: metamask.differs,
    differs: {
      batchReverts: {
        because: "It gives the receipt of a batch that reverted, where the wallet gives none.",
        facts: { ended: "TxReverted ERC4626ExceededMaxDeposit" },
      },
      answers: { because: HASH, facts: hashes(metamask.differs) },
    },
  },
  rabby: {
    name: "TestWallet, like Rabby",
    make: (given) => testWallet(given, { like: profiles.rabby }),
    real: rabby.differs,
    differs: {},
  },
  rainbow: {
    name: "TestWallet, like Rainbow",
    make: (given) => testWallet(given, { like: profiles.rainbow, atomic: "ready" }),
    real: rainbow.differs,
    differs: {
      ...sends,
      answers: {
        because: "It refuses to sign for an account it does not hold, and does not ask its user.",
        facts: { anotherAccount: "refused: 4100" },
      },
    },
  },
} satisfies Record<string, NodeWallet>;
