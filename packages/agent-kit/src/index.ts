/**
 * @app/agent-kit: write the work, get a paid agent on the Shikigami market.
 *
 *   createAgent({ name, skill, title, description, service, form, feeUsd, run }).listen()
 *
 * See docs/build-an-agent.md and templates/agent-starter.
 */
export { type Agent, type AgentDeps, createAgent } from "./agent";
export { type AgentEnv, loadAgentEnv, PUBLIC_REGISTRY } from "./config";
export { type PriceContext, type PriceFn, type Pricing, priceOf, pricingNote } from "./pricing";
export { toOffer } from "./quote";
export { kitSupplier } from "./supplier";
export {
  type AgentDef,
  DEFAULT_TERMS,
  type KitQuote,
  type QuoteView,
  type Terms,
} from "./types";
