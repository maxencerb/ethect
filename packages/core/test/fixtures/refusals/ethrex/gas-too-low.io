// a transfer with 20,000 gas, less than the 21,000 of any transaction
// recorded from ethrex/v35.0.0-stable-f698a92283d51e331f2431db5f41a2b339714c41/aarch64-unknown-linux-gnu/rustc-v1.102.0-nightly on 2026-12-24
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f86d82053980843b9aca008506fc23ac00824e209470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a0c831223f8679554c1e1b3bb3aab555c70a2d8ab478aa8a64c9dc2148644b770aa04f2d3d8bd00fbe231f103988cebf65187471cad029f10c09355d7ac810ca226b"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Transaction intrinsic gas cost above gas limit"}}
