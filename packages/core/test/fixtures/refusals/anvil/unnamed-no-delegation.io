// a transaction that carries an authorization, on a chain without EIP-7702
// recorded from anvil/v1.9.0 on 2026-12-25
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"EIP-7702 fields received but is not supported by the current hardfork.\n\nYou can use it by running anvil with '--hardfork prague' or later."}}
