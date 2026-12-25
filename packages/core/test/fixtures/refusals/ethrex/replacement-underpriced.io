// another transaction at the nonce of a pending one, with fees that do not replace it
// recorded from ethrex/v35.0.0-stable-f698a92283d51e331f2431db5f41a2b339714c41/aarch64-unknown-linux-gnu/rustc-v1.102.0-nightly on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d82053901843b9aca008506fc23ac008252089470997970c51812dc3a010c7d01b50e0d17dc79c80280c001a07019d3dd311dff2ebcc3d4ad3806bf39431f14e9598ec0f1166d0f461aa3a66ba061619f701cd2a9f7820b08ab02ac6357405e07254dee6b44751fcb0a774aad64"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Attempted to replace a pooled transaction with an underpriced transaction"}}
