import { encodeAbiParameters, keccak256, stringToBytes, toHex } from "viem";
import { labelhash, namehash } from "viem/ens";

/**
 * Enhanced Access Control roles (ENSv2): each role is one bit in a nibble; the admin of a role
 * is the same bit shifted 128 places. A subname's owner gets the defaults below; the fleet's
 * owner keeps the admin roles on the records, and may delegate a single record to a key.
 */
export const ROLE_REGISTRAR = 1n << 0n;
export const ROLE_UNREGISTER = 1n << 12n;
export const ROLE_RENEW = 1n << 16n;
export const ROLE_SET_SUBREGISTRY = 1n << 20n;
export const ROLE_SET_RESOLVER = 1n << 24n;
export const ROLE_CAN_TRANSFER_ADMIN = (1n << 28n) << 128n;
/** All roles, as the owner of a fresh registry or resolver is granted. */
export const ALL_ROLES = BigInt(
  "0x1111111111111111111111111111111111111111111111111111111111111111",
);
/** What a subname's owner holds in the registry: manage it, but not mint siblings. */
export const SUBNAME_OWNER_ROLES =
  ROLE_UNREGISTER |
  ROLE_RENEW |
  ROLE_SET_SUBREGISTRY |
  ROLE_SET_RESOLVER |
  (ROLE_UNREGISTER << 128n) |
  (ROLE_RENEW << 128n) |
  (ROLE_SET_SUBREGISTRY << 128n) |
  (ROLE_SET_RESOLVER << 128n) |
  ROLE_CAN_TRANSFER_ADMIN;

/** The role that lets an account set one text record of one name (PermissionedResolver). */
export const ROLE_SET_TEXT = 1n << 4n;

/** The EAC resource of one text key of one name: keccak256(abi.encode(node, keccak256(key))). */
export const textResource = (name: string, key: string) =>
  BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }],
        [namehash(name), keccak256(stringToBytes(key))],
      ),
    ),
  );

export const tokenLabelId = (label: string) => BigInt(labelhash(label));

const OWNED_RESOLVER_ID = keccak256(stringToBytes("OwnedResolver"));
const USER_REGISTRY_ID = keccak256(stringToBytes("UserRegistry"));

/** The salts ens-cli uses, so the same wallet gets the same resolver and subregistry. */
export const ownedResolverSalt = (owner: `0x${string}`) =>
  BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
        [OWNED_RESOLVER_ID, owner, 0n],
      ),
    ),
  );
export const userRegistrySalt = (name: string) =>
  BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }],
        [USER_REGISTRY_ID, namehash(name), 0n],
      ),
    ),
  );
export const word = (n: bigint) => toHex(n, { size: 32 });
