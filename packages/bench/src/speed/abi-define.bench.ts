/**
 * Defining ABIs: human-readable signatures, a large JSON ABI, a contract by
 * hand. A one-time cost, at startup or when a module loads.
 *
 *   cd packages/bench && vpx src/speed/abi-define.bench.ts
 *
 * viem and ox read a JSON ABI as it is, and do their work at each call (viem
 * hashes a selector per `encodeFunctionData`); ethect builds every definition
 * once, selectors and Schemas included. The JSON groups show what that costs.
 */
import { Abi, Contract, Err, Ev, Fn } from "@ethect/core";
import { Abi as OxAbi, AbiFunction as OxAbiFunction } from "ox";
import { parseAbi, parseAbiItem } from "viem";
import { compare } from "../harness.ts";
import { abis } from "./fixtures/data.ts";

const FILE = "abi-define";

/** The names of the functions a definition holds, whatever the library. */
const functionNames = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) {
    return [
      ...new Set(
        (value as ReadonlyArray<{ readonly type?: string; readonly name?: string }>)
          .filter((item) => item.type === "function")
          .map((item) => item.name!),
      ),
    ].sort();
  }
  const fn = (value as { readonly fn: Record<string, unknown> }).fn;
  return [...new Set(Object.keys(fn).map((key) => key.split("(")[0]!))].sort();
};

{
  const signatures = abis.seaportHumanReadableAbi;
  await compare(
    FILE,
    `parse ${signatures.length} human-readable signatures (Seaport)`,
    {
      "ethect Abi.parse": () => Abi.parse(signatures as never),
      "viem parseAbi": () => parseAbi(signatures),
      "ox Abi.from": () => OxAbi.from(signatures),
    },
    // allocation-heavy: a longer window keeps garbage collection from dominating the error
    { same: functionNames, time: 2000 },
  );
}

{
  const signatures = abis.erc20HumanReadableAbi;
  await compare(
    FILE,
    `parse ${signatures.length} human-readable signatures (ERC-20)`,
    {
      "ethect Abi.parse": () => Abi.parse(signatures as never),
      "viem parseAbi": () => parseAbi(signatures),
      "ox Abi.from": () => OxAbi.from(signatures),
    },
    { same: functionNames },
  );
}

{
  const signature = "function transferFrom(address from, address to, uint256 value) returns (bool)";
  await compare(
    FILE,
    "parse one function signature ×100",
    {
      "ethect Fn.parse": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) last = Fn.parse(signature);
        return (last as { name: string }).name;
      },
      "viem parseAbiItem": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) last = parseAbiItem(signature);
        return (last as { name: string }).name;
      },
      "ox AbiFunction.from": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) last = OxAbiFunction.from(signature);
        return (last as { name: string }).name;
      },
    },
    { same: (value) => value },
  );
}

{
  const json = abis.seaportAbi;
  await compare(
    FILE,
    `JSON ABI of ${json.length} items (Seaport)`,
    {
      "ethect Abi.fromJson": () => Abi.fromJson(json),
      "ox Abi.from (JSON)": () => OxAbi.from(json as never),
      "viem (nothing to do)": () => json,
    },
    { same: functionNames, time: 2000 },
  );
}

{
  // the definitions of ERC-20 by hand, as `src/standards/Erc20.ts` writes them
  const define = () =>
    Contract.make({
      name: Fn.view()("name", { inputs: [], output: Abi.string }),
      symbol: Fn.view()("symbol", { inputs: [], output: Abi.string }),
      decimals: Fn.view()("decimals", { inputs: [], output: Abi.uint8 }),
      totalSupply: Fn.view()("totalSupply", { inputs: [], output: Abi.uint256 }),
      balanceOf: Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
      allowance: Fn.view()("allowance", {
        inputs: [Abi.address, Abi.address],
        output: Abi.uint256,
      }),
      transfer: Fn.nonpayable()("transfer", {
        inputs: [Abi.address, Abi.uint256],
        output: Abi.bool,
      }),
      approve: Fn.nonpayable()("approve", { inputs: [Abi.address, Abi.uint256], output: Abi.bool }),
      transferFrom: Fn.nonpayable()("transferFrom", {
        inputs: [Abi.address, Abi.address, Abi.uint256],
        output: Abi.bool,
      }),
      Transfer: Ev.make("Transfer", {
        from: Abi.indexed(Abi.address),
        to: Abi.indexed(Abi.address),
        value: Abi.uint256,
      }),
      Approval: Ev.make("Approval", {
        owner: Abi.indexed(Abi.address),
        spender: Abi.indexed(Abi.address),
        value: Abi.uint256,
      }),
      InsufficientBalance: Err.make("InsufficientBalance", {
        account: Abi.address,
        balance: Abi.uint256,
        needed: Abi.uint256,
      }),
    });
  await compare(
    FILE,
    "define ERC-20 by hand (9 functions, 2 events, 1 error)",
    {
      "ethect Contract.make": define,
      "viem parseAbi (same items)": () =>
        parseAbi([
          ...abis.erc20HumanReadableAbi,
          "error InsufficientBalance(address account, uint256 balance, uint256 needed)",
        ]),
    },
    { same: functionNames },
  );
}

{
  // what the pieces of a definition cost, each on its own
  await compare(
    FILE,
    "define one piece ×100",
    {
      "Fn.view (2 inputs)": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) {
          last = Fn.view()("allowance", {
            inputs: [Abi.address, Abi.address],
            output: Abi.uint256,
          });
        }
        return last;
      },
      "Ev.make (3 fields)": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) {
          last = Ev.make("Transfer", {
            from: Abi.indexed(Abi.address),
            to: Abi.indexed(Abi.address),
            value: Abi.uint256,
          });
        }
        return last;
      },
      "Err.make (3 fields)": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) {
          last = Err.make("InsufficientBalance", {
            account: Abi.address,
            balance: Abi.uint256,
            needed: Abi.uint256,
          });
        }
        return last;
      },
      "Abi.struct (5 fields)": () => {
        let last: unknown;
        for (let index = 0; index < 100; index++) {
          last = Abi.struct({
            a: Abi.address,
            b: Abi.uint256,
            c: Abi.int24,
            d: Abi.bool,
            e: Abi.bytes32,
          });
        }
        return last;
      },
    },
    { time: 2000 },
  );
}
