// a gas limit below what a transaction costs before it runs
// not recorded: written from the source of Hedera's relay 684718ff: https://github.com/hiero-ledger/hiero-json-rpc-relay/blob/684718ff4b8b9de023d75c6df86f1996fecaf0ca/src/relay/lib/errors/JsonRpcError.ts#L95
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"Transaction gas limit provided '20000' is insufficient of intrinsic gas required '21000'"}}
