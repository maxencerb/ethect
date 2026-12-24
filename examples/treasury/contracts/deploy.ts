import { TestSigner } from "@ethect/core/testing";
import { deployNames } from "@ethect/examples-devnet";

/** The owners of the Safe, then people to pay. The wallets of the devnet have the accounts 0 to 3. */
const [, , , , olivia, omar, oscar, ada, grace] = TestSigner.accounts;
export const people = { olivia, omar, oscar, ada, grace };

/** The names of ENS, on the local chain: `ada.eth` for `ada`. */
export const names = deployNames(
  Object.fromEntries(Object.entries(people).map(([name, account]) => [`${name}.eth`, account])),
);
