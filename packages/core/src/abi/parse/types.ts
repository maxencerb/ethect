/**
 * Signatures read in the types: each one as the item a JSON ABI would have
 * for it, or as a message that says why it does not parse.
 *
 * The text is cut at its commas, parentheses and spaces, never read character
 * by character: what a signature costs follows how many parameters it has.
 */
import type * as Fn from "../../contract/Fn.ts";
import type { Elementary } from "../json/elementary.ts";
import type { FromJson, FunctionOf } from "../json/types.ts";

type Space = " " | "\n" | "\t";

type Trim<Text> = Text extends `${Space}${infer Rest}`
  ? Trim<Rest>
  : Text extends `${infer Rest}${Space}`
    ? Trim<Rest>
    : Text;

// --- a parameter --------------------------------------------------------------

/** A parameter, as a JSON ABI writes it. */
type Parameter<T, Name, Topic, Components> = {
  readonly type: T;
  readonly name: Name;
  readonly indexed: Topic;
  readonly components: Components;
};

/**
 * Where a value is kept, or that a field of an event is stored in a topic: written before a name.
 */
type Modifier = "calldata" | "memory" | "storage" | "indexed";

/** The name in the words that follow a type. None is `""`. */
type NameIn<Words> = Words extends `${Modifier}${Space}${infer Name}`
  ? Trim<Name>
  : Words extends Modifier
    ? ""
    : Words;

/** A parameter of a type, from the words that follow it. A name is one word. */
type Worded<T, Words, Components> =
  NameIn<Words> extends `${string}${Space}${string}`
    ? `${NameIn<Words>} is not a name: a name is one word`
    : Parameter<
        T,
        NameIn<Words>,
        Words extends "indexed" | `indexed${Space}${string}` ? true : false,
        Components
      >;

/**
 * A type that is no array, with the arrays written after it. An elementary
 * type is itself, and a struct is a tuple of its members.
 * `Within` is the structs being read: one that holds itself has no end.
 */
type Based<
  Base extends string,
  Dimensions extends string,
  Words,
  Structs,
  Within,
> = Base extends keyof Elementary
  ? Worded<`${Base}${Dimensions}`, Words, undefined>
  : Base extends keyof Structs
    ? Base extends Within
      ? `The struct ${Base} holds itself`
      : Members<Structs[Base], Structs, Within | Base> extends infer Components
        ? Components extends string
          ? Components
          : Worded<`tuple${Dimensions}`, Words, Components>
        : never
    : Base extends ""
      ? "A type is expected"
      : `${Base} is not a type: it is no Solidity type, and no struct of that name is declared`;

/**
 * A parameter that is no inline tuple: `uint256 amount`, `address[] calldata to`, `Order order`.
 */
type Plain<Text, Structs, Within> =
  Trim<Text> extends `${infer T}${Space}${infer Words}`
    ? Typed<T, Payable<Trim<Words>>, Structs, Within>
    : Typed<Trim<Text>, "", Structs, Within>;

/** `address payable` is an `address`. */
type Payable<Words> = Words extends `payable${Space}${infer Rest}`
  ? Trim<Rest>
  : Words extends "payable"
    ? ""
    : Words;

type Typed<T, Words, Structs, Within> = T extends keyof Elementary
  ? Worded<T, Words, undefined>
  : T extends `${infer Base}[${infer Dimensions}`
    ? Based<Base, `[${Dimensions}`, Words, Structs, Within>
    : Based<T & string, "", Words, Structs, Within>;

/** An inline tuple, from its components and what is written after it: arrays, then words. */
type Tupled<Components, After> =
  Trim<After> extends `[${infer Dimensions}`
    ? Dimensions extends `${infer Arrays}${Space}${infer Words}`
      ? Worded<`tuple[${Arrays}`, Trim<Words>, Components>
      : Worded<`tuple[${Dimensions}`, "", Components>
    : Worded<"tuple", Trim<After>, Components>;

// --- parameters ---------------------------------------------------------------

/**
 * The text up to the comma or the parenthesis that ends a parameter, which
 * of the two it is, and the text after it.
 */
type Cut<Text> = Text extends `${infer Piece})${infer After}`
  ? Piece extends `${infer First},${string}`
    ? Text extends `${First},${infer More}`
      ? [First, ",", More]
      : never
    : [Piece, ")", After]
  : "A parenthesis is not closed";

/**
 * Reads parameters, from after the parenthesis that opens them to the one
 * that closes them: the parameters and the text that follows, or a message.
 */
type Listed<
  Text,
  Structs,
  Within,
  Before extends ReadonlyArray<unknown> = [],
> = Text extends `${Space}${infer Rest}`
  ? Listed<Rest, Structs, Within, Before>
  : Text extends `)${infer After}`
    ? Before extends []
      ? [Before, After]
      : "A parameter is missing after a comma"
    : Text extends `(${infer Inside}`
      ? Listed<Inside, Structs, Within> extends [infer Components, infer After]
        ? Cut<After> extends [infer Suffix, infer End, infer More]
          ? Next<Tupled<Components, Suffix>, End, More, Structs, Within, Before>
          : Cut<After>
        : Listed<Inside, Structs, Within>
      : Cut<Text> extends [infer Piece, infer End, infer More]
        ? Next<Plain<Piece, Structs, Within>, End, More, Structs, Within, Before>
        : Cut<Text>;

/** One more parameter read: the next one after a comma, or the end of the list. */
type Next<
  One,
  End,
  More,
  Structs,
  Within,
  Before extends ReadonlyArray<unknown>,
> = One extends string
  ? One
  : End extends ","
    ? Listed<More, Structs, Within, [...Before, One]>
    : [[...Before, One], More];

/** The members of a struct, each one a parameter that ends with `;`. */
type Members<
  Text,
  Structs,
  Within,
  Before extends ReadonlyArray<unknown> = [],
> = Text extends `${infer First};${infer Rest}`
  ? Member<First, Structs, Within> extends infer One
    ? One extends string
      ? One
      : Members<Rest, Structs, Within, [...Before, One]>
    : never
  : Trim<Text> extends ""
    ? Before extends []
      ? "A struct has one member or more"
      : Before
    : Member<Text, Structs, Within> extends infer One
      ? One extends string
        ? One
        : [...Before, One]
      : never;

/** One member: an inline tuple, or a plain parameter. */
type Member<Text, Structs, Within> =
  Trim<Text> extends `(${infer Inside}`
    ? Listed<Inside, Structs, Within> extends [infer Components, infer After]
      ? Tupled<Components, After>
      : Listed<Inside, Structs, Within>
    : Plain<Text, Structs, Within>;

// --- a signature --------------------------------------------------------------

/** What a function does to the chain, from the words after its parameters. */
type Mutability<Words> = Words extends `${"external" | "public"}${Space}${infer Rest}`
  ? Stated<Trim<Rest>>
  : Words extends "external" | "public"
    ? "nonpayable"
    : Stated<Words>;

type Stated<Word> = Word extends ""
  ? "nonpayable"
  : Word extends Fn.Mutability
    ? Word
    : `${Word & string} is not expected after the parameters of a function`;

/** A text that is not one word: it is no name. */
type NotAName = `${string}${Space}${string}` | "";

/** The function a signature declares, from what follows `function`. */
type FunctionItem<Text, Structs> = Text extends `${infer Name}(${infer Inputs}`
  ? Trim<Name> extends NotAName
    ? `${Trim<Name> & string} is not the name of a function: a name is one word`
    : Listed<Inputs, Structs, never> extends [infer In, infer After]
      ? After extends `${infer Said}returns${infer Out}`
        ? Trim<Out> extends `(${infer Outputs}`
          ? Listed<Outputs, Structs, never> extends [infer Returned, infer End]
            ? Trim<End> extends ""
              ? Finished<Trim<Name>, Mutability<Trim<Said>>, In, Returned>
              : `${Trim<End> & string} is not expected after what a function returns`
            : Listed<Outputs, Structs, never>
          : "returns is followed by what is returned, in parentheses"
        : Finished<Trim<Name>, Mutability<Trim<After>>, In, readonly []>
      : Listed<Inputs, Structs, never>
  : "A function has a name, then its parameters in parentheses";

type Finished<Name, M, Inputs, Outputs> = M extends Fn.Mutability
  ? {
      readonly type: "function";
      readonly name: Name;
      readonly stateMutability: M;
      readonly inputs: Inputs;
      readonly outputs: Outputs;
    }
  : M;

/** The event or the error a signature declares, from what follows the word. */
type FieldsItem<
  Kind extends "event" | "error",
  Text,
  Structs,
> = Text extends `${infer Name}(${infer Inputs}`
  ? Trim<Name> extends NotAName
    ? `${Trim<Name> & string} is not the name of an ${Kind}: a name is one word`
    : Listed<Inputs, Structs, never> extends [infer In, infer After]
      ? Trim<After> extends ""
        ? { readonly type: Kind; readonly name: Trim<Name>; readonly inputs: In }
        : [Kind, Trim<After>] extends ["event", "anonymous"]
          ? {
              readonly type: Kind;
              readonly name: Trim<Name>;
              readonly inputs: In;
              readonly anonymous: true;
            }
          : `${Trim<After> & string} is not expected after the parameters of an ${Kind}`
      : Listed<Inputs, Structs, never>
  : `An ${Kind} has a name, then its parameters in parentheses`;

/** A struct declares no item: the other signatures use it. Alone, its members are checked. */
type StructItem<Text, Structs> = Text extends `${infer Name}{${infer Body}}`
  ? Members<Body, Structs, Trim<Name>> extends infer Read
    ? Read extends string
      ? Read
      : undefined
    : never
  : "A struct has a name, then its members in braces";

/** What a signature without spaces around it declares. */
type Read<Signature, Structs> = Signature extends `function${Space}${infer Rest}`
  ? FunctionItem<Rest, Structs>
  : Signature extends `event${Space}${infer Rest}`
    ? FieldsItem<"event", Rest, Structs>
    : Signature extends `error${Space}${infer Rest}`
      ? FieldsItem<"error", Rest, Structs>
      : Signature extends `struct${Space}${infer Rest}`
        ? StructItem<Rest, Structs>
        : Signature extends `${"constructor" | "fallback" | "receive"}${"(" | Space}${string}`
          ? undefined
          : "A signature starts with function, event, error, struct, constructor, fallback or receive";

/**
 * What a signature declares: the item a JSON ABI has for a function, an event
 * or an error, `undefined` for what declares none of them, and a message for
 * a signature that does not parse.
 */
type ItemOf<Signature, Structs> = Read<Trim<Signature>, Structs>;

/**
 * The structs signatures declare: the members of each as they are written, read when one is used.
 */
type StructsOf<Signatures> = {
  readonly [
    Signature in Signatures as Trim<Signature> extends `struct${Space}${infer Name}{${string}`
      ? Trim<Name>
      : never
  ]: Signature extends `${string}{${infer Body}}${string}` ? Body : never;
};

// --- what the functions take and give -----------------------------------------

/**
 * A signature as it is when it parses, and otherwise the message that says why: no signature
 * satisfies it.
 */
type Verdict<Signature, Structs> = string extends Signature
  ? Signature
  : ItemOf<Signature, Structs> extends infer Message extends string
    ? Message
    : Signature;

/** The signatures as they are, each one that does not parse replaced by why. */
export type Checked<Signatures extends ReadonlyArray<string>> = {
  [Index in keyof Signatures]: Verdict<Signatures[Index], StructsOf<Signatures[number]>>;
};

/**
 * The contract a list of signatures declares: the one of the JSON ABI they are
 * read into, item by item. Signatures that are no literals give no item to
 * read: the contract is the loose one.
 */
export type ParseAll<Signatures extends ReadonlyArray<string>> = string extends Signatures[number]
  ? FromJson<ReadonlyArray<unknown>>
  : FromJson<{
      [Index in keyof Signatures]: ItemOf<Signatures[Index], StructsOf<Signatures[number]>>;
    }>;

/**
 * The signature of a constructor as that of a function of this name. None for another signature.
 */
type AsFunction<Signature> = Signature extends `constructor${infer Rest}`
  ? Trim<Rest> extends `(${string}`
    ? `function constructor${Trim<Rest>}`
    : never
  : never;

/** What the signature of a constructor declares, and otherwise a message: why it does not parse. */
type ConstructorItem<Signature, Structs> =
  ItemOf<AsFunction<Signature>, Structs> extends infer Item
    ? Item extends string
      ? Item extends `${string} is not expected after the parameters of a function`
        ? "Only payable follows the parameters of a constructor"
        : Item
      : Item extends {
            readonly stateMutability: "payable" | "nonpayable";
            readonly outputs: readonly [];
          }
        ? Item
        : "Only payable follows the parameters of a constructor"
    : never;

/**
 * The constructor among signatures, as the item of a function of that name. None when there is
 * none.
 */
export type ConstructorIn<Signatures extends ReadonlyArray<string>> = {
  [Index in keyof Signatures]: ConstructorItem<
    Trim<Signatures[Index]>,
    StructsOf<Signatures[number]>
  >;
}[number];

/** {@link Checked}, with the constructor read as well: a contract leaves it out. */
export type CheckedWithConstructor<Signatures extends ReadonlyArray<string>> = {
  [Index in keyof Signatures]: [AsFunction<Trim<Signatures[Index]>>] extends [never]
    ? Verdict<Signatures[Index], StructsOf<Signatures[number]>>
    : ConstructorItem<
          Trim<Signatures[Index]>,
          StructsOf<Signatures[number]>
        > extends infer Message extends string
      ? Message
      : Signatures[Index];
};

/**
 * The signature of a function as it is, and otherwise a message: why it does not parse, or that it
 * is no function.
 */
export type CheckedFn<
  Signature extends string,
  Structs extends ReadonlyArray<string>,
> = string extends Signature
  ? Signature
  : ItemOf<Signature, StructsOf<Structs[number]>> extends infer Item
    ? Item extends string
      ? Item
      : Item extends { readonly type: "function" }
        ? Signature
        : "Fn.parse takes the signature of a function"
    : never;

/**
 * The function a signature declares. One that is only known when the program runs takes any
 * arguments.
 */
export type ParseFn<
  Signature extends string,
  Structs extends ReadonlyArray<string> = readonly [],
> = string extends Signature
  ? Fn.Fn<string, ReadonlyArray<unknown>, unknown, never, Fn.Mutability>
  : FunctionOf<ItemOf<Signature, StructsOf<Structs[number]>>, never>;
