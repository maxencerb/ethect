---
"@ethect/core": patch
---

**A trace says what went to state, as nodes count it since the Glamsterdam fork.** These fields were left out before. They are absent where the node gives none.

- **[`StructLog`](https://ethect.dev/rpc/types/struct-log/)**: `regularGasUsed`, `stateGasUsed` and `gasRefund` on a trace, `stateGasCost` and `stateGasReservoir` on a log.
- **[`CallFrame`](https://ethect.dev/rpc/types/call-frame/)**: `stateGasReservoir`, the gas kept for state when the call started.
