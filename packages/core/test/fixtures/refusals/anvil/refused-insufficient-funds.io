// a transaction of an account that cannot pay for it
// recorded from anvil/v1.9.0 on 2026-11-30
>> {"jsonrpc":"2.0","id":1,"method":"eth_sendRawTransaction","params":["0x02f868827a69800184773594008252089470997970c51812dc3a010c7d01b50e0d17dc79c80180c001a033ac6d33d75d005b9e52af0115a4f97eaa14f3500a58196effd77fa3d0856807a04bacf1240a19653e6ed3521f36c9bd8812b27b3f8e4baf2578f227d5bba38242"]}
<< {"jsonrpc":"2.0","id":1,"error":{"code":-32003,"message":"Insufficient funds for gas * price + value"}}
