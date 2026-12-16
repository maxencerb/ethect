/**
 * The key of `Call.Reader` in a context. A module of its own, which imports nothing: it names
 * the service, and a read of a definition looks its reader up by it, so imports no service.
 */
export const READER = "@ethect/core/Call/Reader";
