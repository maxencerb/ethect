/**
 * The ABI groups, as one function of the results file they write to: `abi`
 * runs them as they are, `abi-jit` with Effect's Schema JIT compiler enabled.
 */
import { Abi, Call, Err, Ev, Fn, Hex } from "@ethect/core";
import { Effect, Result } from "effect";
import {
  AbiEvent as OxAbiEvent,
  AbiError as OxAbiError,
  AbiFunction as OxAbiFunction,
  AbiParameters as OxAbiParameters,
  type Hex as OxHex,
} from "ox";
import {
  decodeAbiParameters,
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  parseEventLogs,
} from "viem";
import { decodeParameters, encodeParameters } from "../../../../core/dist/abi/codec/parameters.mjs";
import { decode as decodeLayout } from "../../../../core/dist/abi/codec/decode.mjs";
import { encode as encodeLayout } from "../../../../core/dist/abi/codec/encode.mjs";
import { componentsOf } from "../../../../core/dist/abi/codec/layout.mjs";
import * as FnInternal from "../../../../core/dist/contract/internal/function.mjs";
import { compare, type Contenders } from "../../harness.ts";
import * as S from "./abi.ts";
import { address, plain, times } from "./data.ts";
import * as P from "./proposed.ts";

const K = 1000;
const run = Effect.runSync;
const bytesOf = (hex: string) => Result.getOrThrow(Hex.toBytesResult(hex));

/** The fields of a decoded event or error, without what is not a field. */
const fieldsOf = (value: unknown) => plain(value, ["log", "_tag", "stack", "name", "cause"]);

export const runAbi = async (file: string, extra: { readonly proposed?: boolean } = {}) => {
  const proposed = extra.proposed ?? true;
  const withProposed = (contenders: Contenders, more: Contenders): Contenders =>
    proposed ? { ...contenders, ...more } : contenders;

  // ---------------------------------------------------------------- (uint256,address)
  {
    const [value, to] = S.pair.values;
    await compare(
      file,
      "abi encode (uint256,address) ×1000",
      withProposed(
        {
          "ethect Abi.encode": times(K, () => run(Abi.encode(S.pair.ethect, [value, to] as never))),
          "ethect encodeParameters": times(K, () =>
            Hex.fromBytes(Result.getOrThrow(encodeParameters(S.pair.ethect, [value, to]))),
          ),
          viem: times(K, () => encodeAbiParameters(S.pair.viem, [value, to])),
          ox: times(K, () => OxAbiParameters.encode(S.pair.viem, [value, to])),
        },
        {
          "ethect (proposed)": times(K, () =>
            Hex.fromBytes(Result.getOrThrow(P.encodeParameters(S.pair.ethect, [value, to]))),
          ),
          "ethect (proposed, Schema kept)": times(
            K,
            P.schemaOnlyVariant(() =>
              Hex.fromBytes(Result.getOrThrow(P.encodeParameters(S.pair.ethect, [value, to]))),
            ),
          ),
        },
      ),
      { same: plain },
    );
    const data = S.pairData;
    await compare(
      file,
      "abi decode (uint256,address) ×1000",
      withProposed(
        {
          "ethect Abi.decode": times(K, () => run(Abi.decode(S.pair.ethect, data))),
          "ethect decodeParameters": times(K, () =>
            Result.getOrThrow(decodeParameters(S.pair.ethect, bytesOf(data))),
          ),
          viem: times(K, () => decodeAbiParameters(S.pair.viem, data)),
          ox: times(K, () => OxAbiParameters.decode(S.pair.viem, data)),
        },
        {
          "ethect (proposed)": times(K, () =>
            Result.getOrThrow(P.decodeParameters(S.pair.ethect, bytesOf(data))),
          ),
          "ethect (proposed, Schema kept)": times(
            K,
            P.schemaOnlyVariant(() =>
              Result.getOrThrow(P.decodeParameters(S.pair.ethect, bytesOf(data))),
            ),
          ),
        },
      ),
      { same: plain },
    );
  }

  // ---------------------------------------------------------------- ERC-20 transfer calldata
  {
    const [to, value] = S.erc20.transfer.args;
    const token = address(99) as never;
    const transfer = S.Erc20.fn.transfer;
    // the contract bound once, as a program keeps it
    const bound = S.Erc20.at(token);
    await compare(
      file,
      "calldata ERC-20 transfer ×1000",
      withProposed(
        {
          "ethect Fn.encodeInput": times(K, () =>
            run(Fn.encodeInput(transfer, to as never, value)),
          ),
          "ethect Call.encode(at().transfer())": times(
            K,
            () => run(Call.encode(S.Erc20.at(token).transfer(to as never, value))).data,
          ),
          "ethect Call.encode(bound.transfer())": times(
            K,
            () => run(Call.encode(bound.transfer(to as never, value))).data,
          ),
          "ethect internal Result": times(K, () =>
            Result.getOrThrow(FnInternal.encodeInput(transfer, [to, value])),
          ),
          "viem (erc20Abi)": times(K, () =>
            encodeFunctionData({ abi: S.erc20Abi, functionName: "transfer", args: [to, value] }),
          ),
          "viem (one item)": times(K, () =>
            encodeFunctionData({
              abi: S.erc20.transfer.viemItem,
              functionName: "transfer",
              args: [to, value],
            }),
          ),
          ox: times(K, () => OxAbiFunction.encodeData(S.erc20.transfer.ox, [to, value])),
        },
        {
          "ethect (proposed)": times(K, () =>
            Result.getOrThrow(P.encodeInput(transfer, [to, value])),
          ),
        },
      ),
      { same: plain },
    );
  }

  // ---------------------------------------------------------------- uint256 result
  {
    const data = S.erc20.balanceOf.data;
    const balanceOf = S.Erc20.fn.balanceOf;
    await compare(
      file,
      "result uint256 (balanceOf) ×1000",
      withProposed(
        {
          "ethect Fn.decodeOutput": times(K, () => run(Fn.decodeOutput(balanceOf, data))),
          "ethect internal Result": times(K, () =>
            Result.getOrThrow(FnInternal.decodeOutput(balanceOf, data)),
          ),
          "viem (erc20Abi)": times(K, () =>
            decodeFunctionResult({ abi: S.erc20Abi, functionName: "balanceOf", data }),
          ),
          ox: times(K, () => OxAbiFunction.decodeResult(S.erc20.balanceOf.ox, data)),
        },
        {
          "ethect (proposed)": times(K, () => Result.getOrThrow(P.decodeOutput(balanceOf, data))),
        },
      ),
      { same: plain },
    );
  }

  // ---------------------------------------------------------------- Position[] result
  for (const count of [100, 1000]) {
    const data = S.positionsData(count);
    const fn = S.positionsFn.ethect;
    const raw = bytesOf(data);
    const components = componentsOf([Abi.array(S.Position)]);
    await compare(
      file,
      `result Position[${count}] (5 fields, dynamic array)`,
      withProposed(
        {
          "ethect Fn.decodeOutput": () => run(Fn.decodeOutput(fn, data)),
          "ethect bytes->plain only": () => Result.getOrThrow(decodeLayout(components, raw))[0],
          viem: () =>
            decodeFunctionResult({ abi: S.positionsFn.viem, functionName: "positions", data }),
          ox: () => OxAbiFunction.decodeResult(S.positionsOx, data),
        },
        {
          "ethect (proposed)": () => Result.getOrThrow(P.decodeOutput(fn, data)),
          "ethect (proposed, Schema kept)": P.schemaOnlyVariant(() =>
            Result.getOrThrow(P.decodeOutput(fn, data)),
          ),
        },
      ),
      // the layout alone keeps `tick` a bigint: compare it as one
      { same: (value) => plain(value) },
    );
  }

  {
    const items = S.positions(1000);
    const type = Abi.array(S.Position);
    const parameters = [{ type: "tuple[]", components: S.positionComponents }] as const;
    const components = componentsOf([type]);
    // what the Schema gives the layout encoder: `tick` as a bigint
    const plainItems = items.map((item) => ({ ...item, tick: BigInt(item.tick) }));
    await compare(
      file,
      "abi encode Position[1000]",
      withProposed(
        {
          "ethect Abi.encode": () => run(Abi.encode(type, items as never)),
          "ethect plain->bytes only": () => Hex.fromBytes(encodeLayout(components, [plainItems])),
          viem: () => encodeAbiParameters(parameters, [items]),
          ox: () => OxAbiParameters.encode(parameters, [items] as never),
        },
        {
          "ethect (proposed)": () =>
            Hex.fromBytes(Result.getOrThrow(P.encodeParameters([type], [items]))),
        },
      ),
      { same: plain },
    );
  }

  // ---------------------------------------------------------------- nested dynamic types
  {
    const fn = S.submitFn.ethect;
    await compare(
      file,
      "calldata nested Order (bytes, string, Leg[10], uint256[10])",
      withProposed(
        {
          "ethect Fn.encodeInput": () => run(Fn.encodeInput(fn, S.order as never)),
          viem: () =>
            encodeFunctionData({ abi: S.submitFn.viem, functionName: "submit", args: [S.order] }),
          ox: () => OxAbiFunction.encodeData(S.submitOx, [S.order] as never),
        },
        { "ethect (proposed)": () => Result.getOrThrow(P.encodeInput(fn, [S.order])) },
      ),
      { same: plain },
    );
    const data = S.orderData;
    await compare(
      file,
      "result nested Order (bytes, string, Leg[10], uint256[10])",
      withProposed(
        {
          "ethect Fn.decodeOutput": () => run(Fn.decodeOutput(fn, data)),
          viem: () => decodeFunctionResult({ abi: S.submitFn.viem, functionName: "submit", data }),
          ox: () => OxAbiFunction.decodeResult(S.submitOx, data),
        },
        { "ethect (proposed)": () => Result.getOrThrow(P.decodeOutput(fn, data)) },
      ),
      { same: plain },
    );
  }

  // ---------------------------------------------------------------- one event log
  for (const [name, log, Event, viemItem, oxItem] of [
    ["ERC-20 Transfer", S.transferLog(1), S.Erc20.ev.Transfer, S.transferEvent, S.ox.Transfer],
    ["Uniswap V3 Swap", S.swapLog(4), S.Swap, S.swapEvent, S.ox.Swap],
  ] as const) {
    await compare(
      file,
      `event ${name}, one log ×1000`,
      withProposed(
        {
          "ethect Ev.decode": times(K, () => Ev.decode(Event as never, [log as never])[0]),
          "viem decodeEventLog": times(
            K,
            () =>
              decodeEventLog({ abi: [viemItem], data: log.data, topics: log.topics as never }).args,
          ),
          "viem parseEventLogs": times(
            K,
            () => parseEventLogs({ abi: [viemItem], logs: [log as never] })[0]!.args,
          ),
          ox: times(K, () => OxAbiEvent.decode(oxItem as OxAbiEvent.AbiEvent, log)),
        },
        { "ethect (proposed)": times(K, () => P.decodeEvents([Event], [log])[0]) },
      ),
      { same: fieldsOf },
    );
  }

  // ---------------------------------------------------------------- many logs
  for (const count of [1000, 10_000]) {
    const logs = S.mixedLogs(count);
    const byTopic = new Map<OxHex.Hex, OxAbiEvent.AbiEvent>(
      Object.values(S.ox).map((event) => [OxAbiEvent.getSelector(event), event]),
    );
    const names = (decoded: ReadonlyArray<unknown>) =>
      (decoded as ReadonlyArray<{ readonly _tag?: string; readonly eventName?: string }>).map(
        (event) => [
          event._tag ?? event.eventName,
          fieldsOf((event as { args?: unknown }).args ?? event),
        ],
      );
    await compare(
      file,
      `events ${count.toLocaleString("en")} mixed logs (Transfer/Approval/Swap)`,
      withProposed(
        {
          "ethect Ev.decode": () => Ev.decode(S.ethectEvents, logs as never),
          "viem parseEventLogs": () => parseEventLogs({ abi: S.eventsAbi, logs: logs as never }),
          "ox loop": () =>
            logs.map((log) => {
              const event = byTopic.get(log.topics[0]!)!;
              return { ...log, eventName: event.name, args: OxAbiEvent.decode(event, log) };
            }),
        },
        {
          "ethect (proposed)": () => P.decodeEvents(S.ethectEvents, logs),
          "ethect (proposed, Schema kept)": P.schemaOnlyVariant(() =>
            P.decodeEvents(S.ethectEvents, logs),
          ),
        },
      ),
      { same: (value) => names(value as ReadonlyArray<unknown>) },
    );
  }

  // ---------------------------------------------------------------- reverts
  {
    const data = S.customErrorData;
    await compare(
      file,
      "revert custom error (address,uint256,uint256) ×1000",
      withProposed(
        {
          "ethect Err.decode": times(K, () => Err.decode([S.InsufficientBalance], data)),
          viem: times(K, () => decodeErrorResult({ abi: [S.insufficientBalanceItem], data }).args),
          ox: times(K, () => OxAbiError.decode(S.insufficientBalanceOx, data, { as: "Object" })),
        },
        {
          "ethect (proposed)": times(K, () => P.decodeError([S.InsufficientBalance], data)),
          "ethect (proposed, no stack)": times(K, () =>
            P.decodeError([S.InsufficientBalance], data, true),
          ),
        },
      ),
      {
        same: (value) => {
          const fields = fieldsOf(value) as Record<string, unknown>;
          if (Array.isArray(fields)) return fields;
          const { account, balance, needed } = fields;
          return [account, balance, needed];
        },
      },
    );
    const reason = S.reasonData;
    await compare(
      file,
      "revert Error(string) ×1000",
      withProposed(
        {
          "ethect Err.decode": times(
            K,
            () => (Err.decode([], reason) as { message: string }).message,
          ),
          viem: times(K, () => decodeErrorResult({ data: reason }).args[0]),
          ox: times(K, () => OxAbiError.decode(OxAbiError.solidityError, reason)),
        },
        {
          "ethect (proposed)": times(
            K,
            () => (P.decodeError([], reason) as { message: string }).message,
          ),
        },
      ),
      { same: (value) => value },
    );
  }
};
