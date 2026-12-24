// a transaction with no tip
// recorded from Geth/v1.17.10-stable-1df30b18/linux-arm64/go1.27.3 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86982053901808504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a0aefbf6c28387fd816f913ecb59088780aa658a0fbd02055850f4bbd889d4ed98a031599f7cd39991b4d21d7a758472c1e5eedad290853e81a6a8c9ee454e42c653"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"transaction gas price below minimum: gas tip cap 0, minimum needed 1"}}
