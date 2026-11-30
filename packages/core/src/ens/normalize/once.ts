/** A value made the first time it is asked for, and kept: nothing is built when a module loads. */
export const once = <A>(make: () => A): (() => A) => {
  let made: { readonly value: A } | undefined;
  return () => (made ??= { value: make() }).value;
};
