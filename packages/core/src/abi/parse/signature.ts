/**
 * Human-readable signatures, read as the items a JSON ABI has for them.
 *
 * ```text
 * function name(type [location] [name], …) [visibility] [view|pure|payable|nonpayable] [returns (type [name], …)]
 * event Name(type [indexed] [name], …) [anonymous]
 * error Name(type [name], …)
 * struct Name { type name; … }
 * ```
 *
 * A type is an elementary one, a struct by its name, or parameters in
 * parentheses, then `[]` or `[3]` for arrays. A constructor, `fallback` and
 * `receive` declare nothing that is called by name.
 */
import { Result } from "effect";
import { elementary } from "../json/elementary.ts";
import type { Kind } from "../json/item.ts";
import { DEPTH, isReference, tooDeep } from "../json/type.ts";
import {
  digits,
  end,
  expect,
  failureOf,
  keyword,
  type Reader,
  readerOf,
  refuse,
  skip,
  symbol,
  word,
} from "./reader.ts";

/** A parameter, as a JSON ABI writes it. */
export interface Parameter {
  readonly type: string;
  readonly name?: string;
  readonly indexed?: true;
  readonly components?: ReadonlyArray<Parameter>;
}

/** What a signature declares, as a JSON ABI writes it. */
export type Item =
  | {
      readonly type: "function";
      readonly name: string;
      readonly stateMutability: "pure" | "view" | "nonpayable" | "payable";
      readonly inputs: ReadonlyArray<Parameter>;
      readonly outputs: ReadonlyArray<Parameter>;
    }
  | {
      readonly type: "event" | "error";
      readonly name: string;
      readonly inputs: ReadonlyArray<Parameter>;
      readonly anonymous?: true;
    };

/** Why a signature does not parse, with what could be read of it. */
export interface Failure {
  readonly kind: Kind | undefined;
  readonly name: string | undefined;
  /** Quotes the signature, and says where it stops being one. */
  readonly message: string;
}

/** A struct that was read. */
interface Struct {
  readonly members: ReadonlyArray<Parameter>;
  /** How many members it has, with those of the structs in it. */
  readonly size: number;
}

/** The structs signatures use by name: the signature that declares each, and what was read. */
export interface Structs {
  readonly declared: ReadonlyMap<string, string>;
  readonly read: Map<string, Struct>;
  /**
   * Why a struct does not parse, and how many others it was read inside of. It does not either
   * inside of more.
   */
  readonly failed: Map<string, readonly [inside: number, reason: string]>;
  /** The members of the structs used so far: those of a struct count each time it is used. */
  used: number;
}

/**
 * How many members the structs of one list have together, each counted where it is used. A
 * contract has hundreds. Structs that each hold the one before twice have billions, in a page of
 * text.
 */
const MOST_MEMBERS = 100_000;

const tooMany = `The structs of an ABI have ${MOST_MEMBERS} members at most, each counted where it is used`;

/**
 * What the type being read is inside of: the structs, by name, and `(` for
 * parameters in parentheses. A struct that holds itself has no end.
 */
type Within = ReadonlyArray<string>;

const LOCATIONS = ["calldata", "memory", "storage"] as const;
const MODIFIERS = [...LOCATIONS, "indexed"] as const;
const NONE: ReadonlyArray<string> = [];

/** The arrays written after a type: `[2][]`. */
const arrays = (reader: Reader): string => {
  let written = "";
  for (let count = 1; symbol(reader, "["); count++) {
    const start = reader.position;
    if (count > DEPTH) refuse(reader, tooDeep, start);
    const length = digits(reader) ?? "";
    if (length.startsWith("0")) refuse(reader, `An array holds 1 item or more: ${length}`, start);
    expect(reader, "]", "The length of an array, or ]");
    written += `[${length}]`;
  }
  return written;
};

/** The members of the struct `name`, read from its signature the first time it is used. */
const membersOf = (
  structs: Structs,
  within: Within,
  name: string,
): Result.Result<ReadonlyArray<Parameter>, string> => {
  const known = structs.read.get(name);
  if (known !== undefined) {
    structs.used += known.size;
    return structs.used > MOST_MEMBERS ? Result.fail(tooMany) : Result.succeed(known.members);
  }
  const failed = structs.failed.get(name);
  if (failed !== undefined && within.length >= failed[0]) return Result.fail(failed[1]);
  const signature = structs.declared.get(name);
  if (signature === undefined) {
    const reason = `${name} is not a type: it is no Solidity type, and no struct of that name is declared`;
    return Result.fail(reason);
  }
  if (within.includes(name)) return Result.fail(`The struct ${name} holds itself`);
  if (within.length === DEPTH) return Result.fail(tooDeep);
  const reader = readerOf(signature);
  // `struct`, then its name: they were read when the struct was found
  word(reader);
  word(reader);
  expect(reader, "{", "An opening brace");
  const members: Array<Parameter> = [];
  const before = structs.used;
  while (reader.failure === undefined && !symbol(reader, "}")) {
    structs.used++;
    members.push(parameter(reader, structs, [...within, name], NONE));
    // the last member may end without one
    if (!symbol(reader, ";") && !reader.text.startsWith("}", skip(reader))) {
      refuse(reader, "A member of a struct ends with ;");
    }
  }
  if (members.length === 0) refuse(reader, "A struct has one member or more");
  end(reader, "Nothing follows the members of a struct");
  const failure = failureOf(reader);
  if (failure !== undefined) {
    structs.failed.set(name, [within.length, failure]);
    return Result.fail(failure);
  }
  structs.read.set(name, { members, size: structs.used - before });
  return Result.succeed(members);
};

/** A type, as `type` and `components` say it in a JSON ABI. */
const type = (
  reader: Reader,
  structs: Structs,
  within: Within,
): Pick<Parameter, "type" | "components"> => {
  const start = skip(reader);
  if (symbol(reader, "(")) {
    if (within.length === DEPTH) refuse(reader, tooDeep, start);
    // what is kept where, or indexed, is said of a parameter and not inside one
    const components = parameters(reader, structs, [...within, "("], NONE);
    return { type: `tuple${arrays(reader)}`, components };
  }
  const name = word(reader);
  if (name === undefined) {
    refuse(reader, "A type is expected");
    return { type: "" };
  }
  const after = skip(reader);
  if (keyword(reader, ["payable"]) !== undefined && name !== "address") {
    refuse(reader, `payable is said of an address: ${name} is not one`, after);
  }
  if (elementary(name) !== undefined) return { type: `${name}${arrays(reader)}` };
  const members = membersOf(structs, within, name);
  if (Result.isFailure(members)) {
    refuse(reader, members.failure, start);
    return { type: "" };
  }
  return { type: `tuple${arrays(reader)}`, components: members.success };
};

/**
 * A parameter: a type, then where it is kept or that it is indexed where `allowed` says so, then a
 * name.
 */
const parameter = (
  reader: Reader,
  structs: Structs,
  within: Within,
  allowed: ReadonlyArray<string>,
): Parameter => {
  const typed = type(reader, structs, within);
  const start = skip(reader);
  const modifier = keyword(reader, MODIFIERS);
  if (modifier !== undefined && !allowed.includes(modifier)) {
    const where = modifier === "indexed" ? "a field of an event" : "a parameter of a function";
    refuse(reader, `${modifier} is said of ${where}`, start);
  } else if (modifier !== undefined && modifier !== "indexed" && !isReference(typed.type)) {
    const reason = `${modifier} is said of a string, bytes, an array or a struct: ${typed.type} is none of them`;
    refuse(reader, reason, start);
  }
  const name = word(reader);
  return {
    ...typed,
    ...(name === undefined ? {} : { name }),
    ...(modifier === "indexed" ? { indexed: true } : {}),
  };
};

/** Parameters, from after the parenthesis that opens them to the one that closes them. */
const parameters = (
  reader: Reader,
  structs: Structs,
  within: Within,
  allowed: ReadonlyArray<string>,
): ReadonlyArray<Parameter> => {
  const list: Array<Parameter> = [];
  if (symbol(reader, ")")) return list;
  do list.push(parameter(reader, structs, within, allowed));
  while (symbol(reader, ","));
  expect(reader, ")", "A comma or a closing parenthesis");
  return list;
};

/** The name of what a signature declares, and its parameters. */
const named = (reader: Reader, structs: Structs, kind: Kind, allowed: ReadonlyArray<string>) => {
  const name = word(reader);
  if (name === undefined) refuse(reader, `The name of the ${kind} is expected`);
  expect(reader, "(", "An opening parenthesis");
  return { name, inputs: parameters(reader, structs, [], allowed) };
};

/** A function, from after the word `function`. */
const functionOf = (reader: Reader, structs: Structs) => {
  const { name, inputs } = named(reader, structs, "function", LOCATIONS);
  keyword(reader, ["external", "public"]);
  const stateMutability = keyword(reader, ["pure", "view", "nonpayable", "payable"]);
  let outputs: ReadonlyArray<Parameter> = [];
  if (keyword(reader, ["returns"]) !== undefined) {
    expect(reader, "(", "An opening parenthesis");
    outputs = parameters(reader, structs, [], LOCATIONS);
  }
  end(
    reader,
    "Only external or public, then pure, view, nonpayable or payable, then returns (…), follow the parameters of a function",
  );
  const item = {
    type: "function",
    name: name ?? "",
    stateMutability: stateMutability ?? "nonpayable",
    inputs,
    outputs,
  } as const;
  return { name, item };
};

/**
 * A constructor, as the item of a function of that name, or why it does not parse: with
 * parameters as those of a function, then `payable` or nothing. None for any other signature.
 */
export const constructorOf = (
  signature: string,
  structs: Structs,
): Result.Result<Item, string> | undefined => {
  const reader = readerOf(signature);
  if (word(reader) !== "constructor") return undefined;
  expect(reader, "(", "An opening parenthesis");
  const inputs = parameters(reader, structs, [], LOCATIONS);
  keyword(reader, ["external", "public"]);
  const stateMutability = keyword(reader, ["nonpayable", "payable"]) ?? "nonpayable";
  end(reader, "Only payable follows the parameters of a constructor");
  const message = failureOf(reader);
  return message === undefined
    ? Result.succeed({
        type: "function",
        name: "constructor",
        stateMutability,
        inputs,
        outputs: [],
      })
    : Result.fail(message);
};

/** An event or an error, from after the word that says which. */
const fieldsOf = (reader: Reader, structs: Structs, kind: "event" | "error") => {
  const { name, inputs } = named(reader, structs, kind, kind === "event" ? ["indexed"] : NONE);
  const anonymous = kind === "event" && keyword(reader, ["anonymous"]) !== undefined;
  end(
    reader,
    kind === "event"
      ? "Only anonymous follows the parameters of an event"
      : "Nothing follows the parameters of an error",
  );
  const item = { type: kind, name: name ?? "", inputs } as const;
  return { name, item: anonymous ? ({ ...item, anonymous } as const) : item };
};

/**
 * What a signature declares: an item, or nothing for a struct, a constructor,
 * `fallback` and `receive`. A signature that does not parse gives why, with
 * its kind and its name when they could be read.
 */
export const read = (
  signature: string,
  structs: Structs,
): Result.Result<Item | undefined, Failure> => {
  const reader = readerOf(signature);
  const kind = word(reader);
  switch (kind) {
    case "struct":
    case "constructor":
    case "fallback":
    case "receive":
      return Result.succeed(undefined);
    case "function":
    case "event":
    case "error": {
      const { name, item } =
        kind === "function" ? functionOf(reader, structs) : fieldsOf(reader, structs, kind);
      const message = failureOf(reader);
      return message === undefined ? Result.succeed(item) : Result.fail({ kind, name, message });
    }
    default: {
      refuse(
        reader,
        "A signature starts with function, event, error, struct, constructor, fallback or receive",
        0,
      );
      return Result.fail({ kind: undefined, name: undefined, message: failureOf(reader) ?? "" });
    }
  }
};

/** The texts in what should be a list of them: the types refuse anything else. */
export const texts = (list: unknown): ReadonlyArray<string> =>
  Array.isArray(list) ? list.filter((text): text is string => typeof text === "string") : [];

/** The structs a list of signatures declares, to be used by name in the others. */
export const structsOf = (signatures: ReadonlyArray<string>): Structs => {
  const declared = new Map<string, string>();
  for (const signature of signatures) {
    const reader = readerOf(signature);
    const name = word(reader) === "struct" ? word(reader) : undefined;
    if (name !== undefined && !declared.has(name)) declared.set(name, signature);
  }
  return { declared, read: new Map(), failed: new Map(), used: 0 };
};
