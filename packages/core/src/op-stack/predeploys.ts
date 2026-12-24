/** The contracts that are at one address on every chain of the OP Stack, from its first block. */
import type * as Address from "../primitives/Address.ts";

/** GasPriceOracle: what a transaction costs beside its gas. */
export const GAS_PRICE_ORACLE = "0x420000000000000000000000000000000000000f" as Address.Address;

/** L2CrossDomainMessenger: it runs the messages of the L1, those of the bridge among them. */
export const L2_MESSENGER = "0x4200000000000000000000000000000000000007" as Address.Address;

/** L2StandardBridge: the tokens of the L1, minted and burnt. */
export const L2_STANDARD_BRIDGE = "0x4200000000000000000000000000000000000010" as Address.Address;

/** L2ToL1MessagePasser: it keeps the hash of every withdrawal. */
export const MESSAGE_PASSER = "0x4200000000000000000000000000000000000016" as Address.Address;
