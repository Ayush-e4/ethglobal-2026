import {
  type Address,
  createPublicClient,
  decodeAbiParameters,
  encodeFunctionData,
  type Hex,
  http,
  type PublicClient,
  parseAbi,
  toHex,
} from "viem";
import { sepolia } from "viem/chains";
import { namehash, packetToBytes, toCoinType } from "viem/ens";

/**
 * What the verifier reads from ENS. Every method resolves to null when the record is simply not
 * there, and throws when ENS could not be asked (the RPC is down): the two mean different things.
 */
export interface EnsReads {
  /** A text record (ENSIP-5). */
  text(name: string, key: string): Promise<string | null>;
  /** The name's address on a chain (ENSIP-9/11: coin type 0x80000000 | chainId). */
  addr(name: string, chainId: number): Promise<Address | null>;
  /** A data record (ENSIP-24), or null. */
  data(name: string, key: string): Promise<Hex | null>;
}

const dataAbi = [
  {
    name: "data",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "node", type: "bytes32" },
      { name: "key", type: "string" },
    ],
    outputs: [{ name: "", type: "bytes" }],
  },
] as const;

const resolveAbi = parseAbi([
  "function resolve(bytes name, bytes data) view returns (bytes result, address resolver)",
]);

/** Sepolia, read-only. SEPOLIA_RPC_URL if set, else viem's public default. */
export function sepoliaClient(rpcUrl = process.env.SEPOLIA_RPC_URL): PublicClient {
  return createPublicClient({
    chain: sepolia,
    transport: http(rpcUrl || undefined, { timeout: 8_000, retryCount: 1 }),
  }) as PublicClient;
}

/**
 * ENS reads through viem (its Universal Resolver support covers ENSv1 and ENSv2 names). A data
 * record is read from the resolver's `data()`; a resolver without it may keep the same value as
 * hex in a text record under the same key (what our scripts do then), so that is read next.
 */
export function viemEnsReads(client: PublicClient = sepoliaClient()): EnsReads {
  return {
    async text(name, key) {
      return (await client.getEnsText({ name, key })) || null;
    },
    async addr(name, chainId) {
      return (await client.getEnsAddress({ name, coinType: toCoinType(chainId) })) || null;
    },
    async data(name, key) {
      // An ENSv2 PermissionedResolver answers only through the Universal Resolver (a direct
      // `data(node, key)` call reverts), so ask that first, as getEnsText does for text records.
      const ur = client.chain?.contracts?.ensUniversalResolver?.address;
      if (ur) {
        const viaUr = await client
          .readContract({
            address: ur,
            abi: resolveAbi,
            functionName: "resolve",
            args: [
              toHex(packetToBytes(name)),
              encodeFunctionData({
                abi: dataAbi,
                functionName: "data",
                args: [namehash(name), key],
              }),
            ],
          })
          .then(([result]) => decodeAbiParameters([{ type: "bytes" }], result)[0])
          .catch(() => null);
        if (viaUr && viaUr !== "0x") return viaUr;
      }
      const resolver = await client.getEnsResolver({ name }).catch(() => null);
      if (resolver) {
        const raw = await client
          .readContract({
            address: resolver,
            abi: dataAbi,
            functionName: "data",
            args: [namehash(name), key],
          })
          .catch(() => null);
        if (raw && raw !== "0x") return raw;
      }
      const text = await client.getEnsText({ name, key });
      return text && /^0x([0-9a-fA-F]{2})+$/.test(text) ? (text as Hex) : null;
    },
  };
}
