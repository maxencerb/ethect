// a transaction whose nonce the account already used, long ago: nonce 0 of an account anyone can sign for
// recorded from reth/v2.11.0-b9abbcc/x86_64-unknown-linux-gnu on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86b0180843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c001a0f6d05112c807b3f702aaafb95feecb9987481f247bff86209b40b7eb2bef799ca0307f64cc1dd36049f78fc9b5c3e82b0adf3f76c03c04cb918e3771719e9ba092"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"nonce too low: next nonce 11821, tx nonce 0"}}
