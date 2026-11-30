// a transaction the node holds already: the same bytes again, while it is pending
// recorded from anvil/v1.9.0 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69010184773594018252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a0317103ae4e3097570924fb9b5a4fb0640b81148f0e8ae7744e9e563b212dc384a075f0dbfae9b50fba652c56476c9ce66d9dec86073fb6de64377f4688abcf10dd"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"transaction already imported"}}
