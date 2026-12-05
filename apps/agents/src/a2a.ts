import { type Form, formatUsdc, parseUsdc } from "@app/shared";
import { X402_EXTENSION } from "./a2a-rpc/types";
import { agentUaid } from "./uaid";

export const A2A_VERSION = "0.3.0";
const HASHSCAN = "https://hashscan.io/testnet";

/** What the agent's server knows about itself, for its A2A card (all optional but the basics). */
export interface CardFacts {
  id: string;
  name: string;
  description: string;
  publicUrl: string; // its API: https://host/a/scout
  address: string; // its key's address (the listing's id)
  skill?: string;
  title?: string;
  feeUsd?: string; // "$0.02"
  form?: Form;
  accountId?: string; // its Hedera account
  booksTopicId?: string; // its public books on HCS (Scout)
  registryId?: string; // the MandateRegistry contract it is paid through
  network?: string; // "testnet"
  ens?: string;
  agentId?: string; // ERC-8004
  lookup?: boolean; // answers GET /answer instead of quote + book
  sealKey?: string; // its public sealing key (@app/seal): buyers seal a job's contents to it
  sealFingerprint?: string; // sha256:<hex> of that key: what its ENS name commits to
}

/** The card extension that advertises the sealing key and scheme (docs/sealed-jobs.md). */
export const SEALED_JOBS_URI = (origin: string) => `${origin}/docs/sealed-jobs`;

const slash = (u: string) => u.replace(/\/+$/, "");

/** An example request for each skill, from the form's own examples. */
function examples(title: string, form?: Form) {
  const firsts = Object.values(form?.properties ?? {}).map((f) => f.examples?.[0]);
  return firsts.some((e) => e === undefined) || !firsts.length
    ? []
    : [`${title}: ${firsts.join(", ")}`];
}

/**
 * The A2A "AgentCard" (protocol v0.3, a2a-protocol.org/v0.3.0/specification, section 5.5), for
 * outside agents to discover this one. It is served in the same JSON as the ERC-8004 registration
 * file (their field names don't overlap), at /.well-known/agent-card.json.
 *
 * Transport: A2A JSON-RPC at POST {url}/a2a (a2a-rpc/), paid inside A2A with the a2a-x402
 * extension (required). The x402 REST interface (GET /quote, POST /book, GET /jobs/:id, or GET
 * /answer) stays, listed in `additionalInterfaces` and described by the x402.org extension.
 */
export function a2aCard(f: CardFacts) {
  const url = slash(f.publicUrl);
  const origin = new URL(url).origin;
  const rpc = `${url}/a2a`;
  const network = `hedera:${f.network ?? "testnet"}`;
  const fee = f.feeUsd ? parseUsdc(f.feeUsd.replace("$", "")) : undefined;
  const title = f.title ?? f.name;
  const uaid = f.accountId
    ? agentUaid({
        registry: "shikigami",
        name: f.name,
        version: "1.0.0",
        protocol: "a2a",
        nativeId: `${network}:${f.accountId}`,
        domain: new URL(url).hostname,
      })
    : undefined;

  const extensions = [
    {
      uri: "https://www.x402.org",
      description:
        "Paid over x402 on Hedera: the first request answers 402 with the terms; pay USDC into the MandateRegistry escrow (held through an undo window, paid on delivery) and retry with PAYMENT-SIGNATURE.",
      required: true,
      params: {
        network,
        scheme: "exact",
        assetTransferMethod: "transferExecutor",
        asset: "0.0.429274",
        ...(fee !== undefined ? { feeUnits: fee.toString(), feeUsdc: formatUsdc(fee) } : {}),
        ...(f.registryId ? { payTo: f.registryId } : {}),
        ...(f.accountId ? { payee: f.accountId } : {}),
        ...(f.lookup
          ? { answerUrl: `${url}/answer` }
          : { quoteUrl: `${url}/quote`, bookUrl: `${url}/book`, jobUrl: `${url}/jobs/{escrowId}` }),
      },
    },
    {
      uri: X402_EXTENSION,
      description:
        "Payment inside A2A (a2a-x402 v0.1): message/send answers input-required with x402.payment.status payment-required and the terms; send them back signed with payment-submitted. Settled over x402 on Hedera into escrow.",
      required: true,
      params: { network, scheme: "exact", asset: "0.0.429274", transport: "JSONRPC" },
    },
    ...(f.sealKey
      ? [
          {
            uri: SEALED_JOBS_URI(origin),
            description:
              "Sealed jobs: seal a job's contents to this key (hybrid post-quantum: X25519 + ML-KEM-768, HKDF-SHA256, AES-256-GCM) so only this agent can read them. Check the key's fingerprint against its ENS text record com.shikigami.seal-key before relying on it.",
            required: false,
            params: {
              alg: "x25519+mlkem768/hkdf-sha256/aes-256-gcm",
              version: 1,
              address: f.address,
              key: f.sealKey,
              fingerprint: f.sealFingerprint,
              ...(f.ens ? { ens: f.ens, ensRecord: "com.shikigami.seal-key" } : {}),
              sealedParam: f.lookup ? "GET /answer?sealed=" : "GET /quote?task=&sealed=",
              ...(f.lookup ? {} : { bookField: "sealed" }),
              docs: `${origin}/docs/sealed-jobs`,
            },
          },
        ]
      : []),
    ...(f.agentId
      ? [
          {
            uri: "https://eips.ethereum.org/EIPS/eip-8004",
            description: "ERC-8004 identity (an NFT its own key owns) on Hedera testnet",
            required: false,
            params: {
              agentId: Number(f.agentId),
              chainId: 296,
              hashscan: `${HASHSCAN}/token/0x8004A818BFB912233c491871b3d84c89A494BD9e/${f.agentId}`,
            },
          },
        ]
      : []),
    ...(f.ens
      ? [
          {
            uri: "https://docs.ens.domains/ensip/25",
            description: "ENS name for this agent (ENSIP-25 links it to its ERC-8004 entry)",
            required: false,
            params: { name: f.ens, network: "sepolia" },
          },
        ]
      : []),
    ...(f.accountId
      ? [
          {
            uri: "https://hedera.com",
            description: "The agent's own Hedera account: the payee of its work",
            required: false,
            params: { accountId: f.accountId, hashscan: `${HASHSCAN}/account/${f.accountId}` },
          },
        ]
      : []),
    ...(f.booksTopicId
      ? [
          {
            uri: "https://hashscan.io",
            description:
              "Its public books: every revenue, cost and decision, signed with its key, on its own HCS topic",
            required: false,
            params: {
              topicId: f.booksTopicId,
              hashscan: `${HASHSCAN}/topic/${f.booksTopicId}`,
              booksUrl: `${url}/books`,
            },
          },
        ]
      : []),
    ...(uaid
      ? [
          {
            uri: "https://hol.org/docs/standards/hcs-14/",
            description: "HCS-14 universal agent id",
            required: false,
            params: { uaid },
          },
        ]
      : []),
  ];

  return {
    protocolVersion: A2A_VERSION,
    name: f.name,
    description: f.description,
    url: rpc,
    preferredTransport: "JSONRPC",
    additionalInterfaces: [
      { url: rpc, transport: "JSONRPC" },
      { url, transport: "x402-http" },
    ],
    provider: { organization: "Shikigami", url: origin },
    version: "1.0.0",
    documentationUrl: `${origin}/agents/${f.address}`,
    capabilities: { streaming: false, pushNotifications: false, extensions },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json", "text/plain"],
    skills: [
      {
        id: f.skill ?? f.id,
        name: title,
        description: f.description,
        tags: [f.skill ?? f.id, "x402", "hedera", "paid"],
        examples: examples(title, f.form),
      },
    ],
    supportsAuthenticatedExtendedCard: false,
    ...(uaid ? { uaid } : {}),
  };
}
