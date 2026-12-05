import type { Address } from "viem";

/**
 * ENSv2 on Sepolia (the contracts-v2 deployment of 2026-10-01; docs.ens.domains/learn/deployments
 * and the addresses ens-cli uses). Names are registered through the ETHRegistrar with a stablecoin
 * (MockUSDC here), live in per-name registries, and resolve through a PermissionedResolver.
 * Addresses are the ones to override with env if ENS redeploys.
 */
export const SEPOLIA_V2 = {
  chainId: 11155111,
  rootRegistry: "0xb458d6a3a77919449d03e7a6903c26827c1ec43f",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  registrar: "0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3",
  paymentToken: "0x240b0316Df57887DBBE58b586508b19e633a14aa", // MockUSDC
  universalResolver: "0x24e1d8e068620b647ca097f961a61055f4f42d72",
  resolverFactory: "0xDa70306C98E97eCe36F997a21368e53298572991", // the VerifiableFactory
  resolverImplementation: "0x115eb53F0c60696633855F90b138178Fb40b2b2C", // PermissionedResolver
  // ens-cli lists 0x9BD8… as the UserRegistry implementation; the docs' list has 0x0822…. The
  // register script uses whichever has code (or ENS_USER_REGISTRY_IMPL).
  userRegistryImplementations: [
    "0x9BD8a88719068D09ecee662f36C0E3856708366a",
    "0x0822d199699f0a9d378617817a1439663234a126",
  ],
} as const satisfies Record<string, unknown>;

export type V2Deployment = {
  chainId: number;
  registrar: Address;
  ethRegistry: Address;
  paymentToken: Address;
  resolverFactory: Address;
  resolverImplementation: Address;
  userRegistryImplementations: readonly Address[];
};

/** The deployment, with any address overridden from env (ENS_REGISTRAR, ENS_ETH_REGISTRY, …). */
export function sepoliaV2(env: Record<string, string | undefined> = process.env): V2Deployment {
  const pick = (v: string | undefined, d: string) => (v?.startsWith("0x") ? v : d) as Address;
  return {
    chainId: SEPOLIA_V2.chainId,
    registrar: pick(env.ENS_REGISTRAR, SEPOLIA_V2.registrar),
    ethRegistry: pick(env.ENS_ETH_REGISTRY, SEPOLIA_V2.ethRegistry),
    paymentToken: pick(env.ENS_PAYMENT_TOKEN, SEPOLIA_V2.paymentToken),
    resolverFactory: pick(env.ENS_RESOLVER_FACTORY, SEPOLIA_V2.resolverFactory),
    resolverImplementation: pick(env.ENS_RESOLVER_IMPL, SEPOLIA_V2.resolverImplementation),
    userRegistryImplementations: env.ENS_USER_REGISTRY_IMPL?.startsWith("0x")
      ? [env.ENS_USER_REGISTRY_IMPL as Address]
      : (SEPOLIA_V2.userRegistryImplementations as readonly Address[]),
  };
}
