/**
 * The key of `Call.Reader` in a context. A module of its own, which imports nothing: a call
 * looks its reader up by this key, so that a definition ships no service and no reader.
 */
export const READER = "@ethect/core/Call/Reader";
