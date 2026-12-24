// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from besu/v26.11.3/linux-aarch_64/openjdk-java-25 on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d8205390184773594008504a817c8008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a0cf6a65c104d0e91ff39b7cc89d81af0c460f4baee566f602e5976ec5340ed819a0497c77ade623439f02194ab8ce04898b514843a2e826a4eb535466090b9187a1"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Replacement transaction underpriced"}}
