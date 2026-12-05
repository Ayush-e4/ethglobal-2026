import {
  type Address,
  concat,
  encodeAbiParameters,
  getContractAddress,
  type Hex,
  keccak256,
} from "viem";

/**
 * Where the VerifiableFactory puts a proxy (an EIP-1167 clone of its `proxyLogic`, salted with
 * the deployer): the same formula ens-cli uses, so a re-run finds what an earlier run deployed.
 */
export function proxyAddress(d: {
  factory: Address;
  proxyLogic: Address;
  deployer: Address;
  salt: bigint;
}): Address {
  const outerSalt = keccak256(
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [d.deployer, d.salt]),
  );
  const bytecode: Hex = concat([
    "0x3d604d80600a3d3981f3363d3d373d3d3d363d73",
    d.proxyLogic,
    "0x5af43d82803e903d91602b57fd5bf3",
    outerSalt,
  ]);
  return getContractAddress({ bytecode, from: d.factory, opcode: "CREATE2", salt: outerSalt });
}
