/** The part of an agent card the HOL registration is built from. */
interface Card {
  name: string;
  description: string;
  skills?: { id: string; tags?: string[] }[];
  uaid?: string;
  documentationUrl?: string;
}

interface Enums {
  ProfileType: { AI_AGENT: unknown };
  AIAgentType: { MANUAL: unknown };
  AIAgentCapability: { DATA_ANALYSIS: unknown };
}

/**
 * What HOL's `client.registerAgent` takes (standards-sdk): an AI-agent profile, routed to the
 * agent's A2A endpoint. `enums` are the SDK's own, so the numbers are never guessed.
 */
export function registrationPayload(card: Card, endpoint: string, e: Enums) {
  return {
    profile: {
      version: "1.0.0",
      type: e.ProfileType.AI_AGENT,
      display_name: card.name,
      bio: card.description.slice(0, 500),
      ...(card.documentationUrl ? { socials: [] } : {}),
      aiAgent: {
        type: e.AIAgentType.MANUAL,
        model: "gpt-6-luna",
        capabilities: [e.AIAgentCapability.DATA_ANALYSIS],
      },
    },
    registry: "hashgraph-online",
    communicationProtocol: "a2a",
    endpoint,
    metadata: {
      provider: "Shikigami",
      ...(card.uaid ? { shikigamiUaid: card.uaid } : {}),
      ...(card.documentationUrl ? { page: card.documentationUrl } : {}),
      skills: (card.skills ?? []).map((s) => s.id),
    },
  };
}
