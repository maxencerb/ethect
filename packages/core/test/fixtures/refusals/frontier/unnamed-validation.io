// a transaction the chain does not take, for a reason it does not say
// not recorded: written from the source of Frontier f04f155a: https://github.com/polkadot-evm/frontier/blob/f04f155a212cb4df65b78c7140257533a942c2ee/client/rpc/src/eth/format.rs#L56
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"transaction validation error"}}
