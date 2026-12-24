// a transaction whose cap is below the base fee
// recorded from reth/v2.11.0-b9abbcc/aarch64-unknown-linux-gnu on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f8648205398001018252089470997970c51812dc3a010c7d01b50e0d17dc79c88080c080a0c70e3d1c30926ed00f2171fb7e0f948977c2d36ef63e1bc546d7971fa3dc1bb2a06830b1f1d7c8fe5ab5cee3af81e7f66952eb95ae15d1f6c728654ce722494b92"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"transaction underpriced"}}
