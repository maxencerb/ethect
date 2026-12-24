// a transaction while the one before it is being signed
// not recorded: written from the source of Ambire common 30fd0b37bb: src/controllers/requests/requests.ts
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1"}]}
<< {"error":{"code":-32003,"message":"Please wait until the previous transaction is fully processed before adding a new one."}}
