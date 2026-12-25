/**
 * The names of positional params.
 *
 * A tuple of schemas carries no names, so the arguments of a definition would
 * read `args_0`, `args_1`. A definition takes the names as a type of its own:
 * a tuple whose labels are the names, `[address: _, block?: _]`.
 */

/** Stands for the type of a param where only its name is said: its schema gives the type. */
export type _ = unknown;

/**
 * The names of a definition that is given none.
 *
 * It ends with `& {}` so that it is shown, and written in the declarations a program emits, as
 * the array it is and not under its name, which no program can import.
 */
export type Unnamed = ReadonlyArray<unknown> & {};

/** A tuple reduced to how many elements it has and which are optional. */
type Shape<Tuple> = { readonly [Index in keyof Tuple]: _ };

/** `Args` under the names of `Names`, or as they are when there are none. */
export type Named<
  Args extends ReadonlyArray<unknown>,
  Names extends ReadonlyArray<unknown>,
> = number extends Names["length"]
  ? Args
  : { [Index in keyof Names]: Index extends keyof Args ? Required<Args>[Index] : never };

/**
 * `unknown` for names that are those of the params, one each and optional
 * where the param is, and otherwise a message no value satisfies.
 */
export type Matching<Args, Names extends ReadonlyArray<unknown>> = number extends Names["length"]
  ? unknown
  : [Shape<Args>, Shape<Names>] extends [Shape<Names>, Shape<Args>]
    ? unknown
    : "The names are not those of the params";

/**
 * A definition as an argument. It is left out when there is nothing to say, and names say something:
 * under them, the definition is there and has its `inputs`.
 */
export type Defined<
  Names extends ReadonlyArray<unknown>,
  Inputs,
  Definition,
> = number extends Names["length"]
  ? [definition?: Definition]
  : Names extends readonly []
    ? [definition?: Definition]
    : [definition: Definition & { readonly inputs: Inputs }];
