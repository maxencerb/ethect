/**
 * Where Safe published the contracts its accounts work with: at the same addresses on every chain
 * that has them, since a factory puts them where their code says. Lowercase, as every address in
 * memory.
 *
 * 1.3.0 is at one of two addresses, by the factory that could publish it on the chain.
 */
import type * as Address from "../primitives/Address.ts";

/** The versions of a Safe that are read, signed for and run. */
export type Version = "1.3.0" | "1.4.1" | "1.5.0";

type Addresses = Readonly<Record<Version, ReadonlyArray<Address.Address>>>;

/** Runs several calls, and refuses one that is a delegatecall. */
export const multiSendCallOnly = {
  "1.3.0": [
    "0x40a2accbd92bca938b02010e17a5b8929b49130d",
    "0xa1dabef33b3b82c7814b6d82a79e50f4ac44102b",
  ],
  "1.4.1": ["0x9641d764fc13c8b624c04430c7356c1c7c8102e2"],
  "1.5.0": ["0xa83c336b20401af773b6219ba5027174338d1836"],
} as unknown as Addresses;

/** Runs several calls, each a call or a delegatecall. */
export const multiSend = {
  "1.3.0": [
    "0xa238cbeb142c10ef7ad8442c6d1f9e89e07e7761",
    "0x998739bfdaadde7c933b942a68053933098f9eda",
  ],
  "1.4.1": ["0x38869bf66a61cf6bdb996a6ae40d5853fd43b526"],
  "1.5.0": ["0x218543288004cd07832472d464648173c77d7eb7"],
} as unknown as Addresses;

/** What a new Safe is made with. */
export interface Deployment {
  /** The contract that puts a Safe at the address its setup says. */
  readonly factory: Address.Address;
  /** The code every Safe of the version runs, until `toL2` replaces it. */
  readonly singleton: Address.Address;
  /**
   * The same with one more event per transaction, which Safe's own service reads on other chains
   * than Ethereum.
   */
  readonly singletonL2: Address.Address;
  /** Run once by a new Safe: on any chain but Ethereum, it takes the code of `singletonL2`. */
  readonly toL2: Address.Address;
  readonly fallbackHandler: Address.Address;
  readonly multiSend: Address.Address;
  /** The hash of the creation code of the proxy that `factory` makes for `singleton`. */
  readonly proxy: string;
}

/** The deployments a new Safe can be of. */
export const deployments = {
  "1.4.1": {
    factory: "0x4e1dcf7ad4e460cfd30791ccc4f9c8a4f820ec67",
    singleton: "0x41675c099f32341bf84bfc5382af534df5c7461a",
    singletonL2: "0x29fcb43b46531bca003ddc8fcb67ffe91900c762",
    toL2: "0xbd89a1ce4dde368ffab0ec35506eece0b1ffdc54",
    fallbackHandler: "0xfd0732dc9e303f09fcef3a7388ad10a83459ec99",
    multiSend: "0x38869bf66a61cf6bdb996a6ae40d5853fd43b526",
    proxy: "0x76733d705f71b79841c0ee960a0ca880f779cde7ef446c989e6d23efc0a4adfb",
  },
  "1.5.0": {
    factory: "0x14f2982d601c9458f93bd70b218933a6f8165e7b",
    singleton: "0xff51a5898e281db6dfc7855790607438df2ca44b",
    singletonL2: "0xedd160febbd92e350d4d398fb636302fccd67c7e",
    toL2: "0x900c7589200010d6c6ecaae5b06ebe653bc2d82a",
    fallbackHandler: "0x3efcbb83a4a7afcb4f68d501e2c2203a38be77f4",
    multiSend: "0x218543288004cd07832472d464648173c77d7eb7",
    proxy: "0x9dd695a8d96e2c0f6ede304e13cc2efe754fa353b7389a23340c9317113bc975",
  },
} as unknown as Readonly<Record<"1.4.1" | "1.5.0", Deployment>>;
