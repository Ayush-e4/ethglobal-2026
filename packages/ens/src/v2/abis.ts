import { parseAbi } from "viem";

/** ETHRegistrar (ENSv2): commit-reveal registration, paid in an ERC-20. */
export const registrarAbi = parseAbi([
  "function commit(bytes32 commitment)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function isAvailable(string label) view returns (bool)",
  "function MIN_COMMITMENT_AGE() view returns (uint64)",
]);

/** A permissioned registry (the .eth registry, or a UserRegistry subregistry). */
export const registryAbi = parseAbi([
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function getSubregistry(string label) view returns (address)",
  "function findOwner(string label) view returns (address)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expires) returns (uint256 tokenId)",
  "function setResolver(uint256 anyId, address resolver)",
  "function setSubregistry(uint256 tokenId, address registry)",
]);

export const factoryAbi = parseAbi([
  "function proxyLogic() view returns (address)",
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)",
]);

export const userRegistryAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants)",
]);

export const universalResolverAbi = parseAbi([
  "function isENSv2() view returns (bool)",
  "function findResolver(bytes name) view returns (address resolver, bytes32 node, uint256 offset)",
]);

/** The ENSv2 PermissionedResolver: records are set by DNS-encoded name, with per-record roles. */
export const permissionedResolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function authorizeTextRoles(bytes name, string key, address account, bool grant) returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function supportsInterface(bytes4) view returns (bool)",
]);

/** The ENSv1-style public resolver's setters (by namehash), for a name whose resolver is one. */
export const publicResolverAbi = parseAbi([
  "function setText(bytes32 node, string key, string value)",
  "function setAddr(bytes32 node, uint256 coinType, bytes a)",
  "function multicall(bytes[] data) returns (bytes[] results)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);
