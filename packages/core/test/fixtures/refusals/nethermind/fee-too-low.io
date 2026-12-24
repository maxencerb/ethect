// a fee below what the pool takes
// not recorded: written from the source of Nethermind 2.2.2: https://github.com/NethermindEth/nethermind/blob/2.2.2/src/Nethermind/Nethermind.TxPool/TxPoolErrorMessages.cs#L13
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a076381209471c20a304c1cfd258119d5d725f8cf11ff5db32305da7efebede177a05c21960c1525a6bba00e722463ea40c3b806f13bdb75e90d7199f9e35e80cd53"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"transaction underpriced"}}
