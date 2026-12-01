/**
 * A value for a parameter of a JSON ABI, that viem and this library both
 * take: an integer of 48 bits or fewer is a `number`, an address is lowercase,
 * and a tuple is an object when each of its components has a name.
 */
import type { AbiParameter } from "viem";

const ARRAY = /^(.*)\[(\d*)\]$/s;
const hex = (bytes: number, seed: number) =>
  `0x${Array.from({ length: bytes }, (_, index) => ((seed + index) % 256).toString(16).padStart(2, "0")).join("")}`;

/** Whether every parameter has a name of its own: their values are then an object. */
export const allNamed = (parameters: ReadonlyArray<AbiParameter>): boolean =>
  parameters.every((parameter) => parameter.name !== undefined && parameter.name !== "") &&
  new Set(parameters.map((parameter) => parameter.name)).size === parameters.length;

/** The values of parameters: by name when each has one, by position otherwise. */
export const several = (parameters: ReadonlyArray<AbiParameter>, seed = 1): unknown => {
  const values = parameters.map((parameter, index) => sample(parameter, seed + index));
  return allNamed(parameters)
    ? Object.fromEntries(parameters.map((parameter, index) => [parameter.name, values[index]]))
    : values;
};

const typed = (type: string, components: ReadonlyArray<AbiParameter>, seed: number): unknown => {
  const list = ARRAY.exec(type);
  if (list !== null) {
    const [, item = "", length] = list;
    const count = length === "" ? 2 : Number(length);
    return Array.from({ length: count }, (_, index) => typed(item, components, seed + index));
  }
  if (type === "tuple") return several(components, seed);
  if (type === "address") return hex(20, seed);
  if (type === "bool") return seed % 2 === 1;
  if (type === "string") return `text ${seed}`;
  if (type === "bytes") return hex(seed % 40, seed);
  if (type.startsWith("bytes")) return hex(Number(type.slice(5)), seed);
  const bits = Number(type.replace(/^u?int/, "") || "256");
  const value = type.startsWith("int") ? -seed : seed;
  return bits <= 48 ? value : BigInt(value);
};

/** A value of the type of a parameter. `seed` makes two values differ. */
export const sample = (parameter: AbiParameter, seed = 1): unknown =>
  typed(parameter.type, "components" in parameter ? parameter.components : [], seed);

/** The values of the inputs of a function, in order. */
export const samples = (parameters: ReadonlyArray<AbiParameter>): ReadonlyArray<unknown> =>
  parameters.map((parameter, index) => sample(parameter, index + 1));
