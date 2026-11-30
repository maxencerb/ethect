// a transaction whose nonce the account already used, long ago: nonce 0 of an account anyone can sign for
// recorded from Geth/v1.17.10-stable-1df30b18/linux-amd64/go1.25.14 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86e83088bb080843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a021058bb2c3b85d0bbae77f16119c215341a071b40bfb62a9e3c5755f8f399f03a066aafb4a1903769de8513cd54573e7553fcf39ef0b028c855f0cb6526a73fce4"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"nonce too low: next nonce 334, tx nonce 0"}}
