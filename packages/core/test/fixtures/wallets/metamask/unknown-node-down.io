// a transaction whose node answers 404 or a 5xx: the code of a request that is open
// not recorded: written from the source of MetaMask core b79092587f: packages/network-controller/src/rpc-service/rpc-service.ts
>> {"method":"eth_sendTransaction","params":[{"from":"0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266","to":"0x70997970c51812dc3a010c7d01b50e0d17dc79c8","value":"0x1"}]}
<< {"error":{"code":-32002,"message":"RPC endpoint not found or unavailable."}}
