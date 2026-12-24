/** A deployment, from the module by its own path: `Deploy`, and never `@ethect/core`. */
import * as Deploy from "@ethect/core/Deploy";

export const deployVault = Deploy.parse(
  ["constructor(address owner, uint256 cap) payable", "error CapIsZero()"],
  "0x6001",
);
export const vault = (owner: Parameters<typeof deployVault>[0]) => deployVault(owner, 1n);
export const found = (
  owner: Parameters<typeof deployVault>[0],
  salt: Parameters<typeof Deploy.deterministic>[0],
) => Deploy.find(vault(owner).pipe(Deploy.deterministic(salt)));
