// a fee too low for the next blocks
// not recorded: written from the source of Lotus dc5719e5: https://github.com/filecoin-project/lotus/blob/dc5719e5e5bb38544d6c8658e5928ec4d55d2b7b/chain/messagepool/messagepool.go#L682
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":1,"message":"GasFeeCap doesn't meet base fee lower bound for inclusion in the next 20 blocks (GasFeeCap: 100, baseFeeLowerBound: 5000): validation failure"}}
