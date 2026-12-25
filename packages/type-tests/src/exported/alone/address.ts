/** An address constant alone: the module `Address` by its own path, and never `@ethect/core`. */
import * as Address from "@ethect/core/Address";

export const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
export const constant = <const Text extends string>(text: Text) => Address.makeUnsafe(text);
/** What it fails with is named by the module: `Address.Error`. */
export const recipient = (typed: string) => Address.make(typed);
