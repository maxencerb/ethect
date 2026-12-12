/**
 * How the Schema of an error class is made: its instances written as their tag and their
 * fields, and read back as the class. Every module of Schemas of errors builds on this one,
 * which imports none of them: a Schema is built when it is asked for, never when a module
 * loads, so modules of errors and of their Schemas may import each other.
 */
import { Schema, SchemaAST, SchemaGetter } from "effect";

/** An error class: what `new` makes has a tag. */
export type Tagged = new (fields: any) => { readonly _tag: string };

/** The instances of a class as their tag and fields, read back as the class. */
export const ofClass = (Class: Tagged, tag: string, fields: Schema.Struct.Fields): Schema.Top => {
  const names = Object.keys(fields);
  // a field that may be absent is left out when it is `undefined`; any other is written, as
  // its Schema writes `undefined`
  const optional = new Set(names.filter((name) => SchemaAST.isOptional(fields[name]!.ast)));
  return Schema.instanceOf(Class).pipe(
    Schema.encodeTo(Schema.TaggedStruct(tag, fields), {
      decode: SchemaGetter.transform((value: { readonly [field: string]: unknown }) => {
        const { _tag, ...rest } = value;
        return new Class(rest);
      }),
      encode: SchemaGetter.transform((error: object) => {
        const encoded: { [field: string]: unknown } = { _tag: tag };
        for (const name of names) {
          const value = (error as { readonly [field: string]: unknown })[name];
          if (value !== undefined || !optional.has(name)) encoded[name] = value;
        }
        return encoded as never;
      }),
    }),
  );
};

/**
 * A Schema made the first time it is asked for. The class is read then, not when this module
 * loads: a module of errors may import this one back.
 */
export const once = <C extends Tagged>(
  build: () => Schema.Top,
  // written out, not under a name of this file: a program that exports a union of these names
  // each part, and could not name a type of this file
): (() => Schema.Codec<InstanceType<C>, { readonly _tag: string }>) => {
  let made: Schema.Top | undefined;
  return () => (made ??= build()) as never;
};
