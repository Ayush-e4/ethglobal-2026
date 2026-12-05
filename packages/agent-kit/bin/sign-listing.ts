// Signs Shikigami's "I run this agent" message with this agent's own key (AGENT_PRIVATE_KEY in
// its .env), to list it. The key stays here; only the signature is printed.
// Run from the agent's folder: pnpm --filter <agent> sign-listing "<message from the List page>"
import { privateKeyToAccount } from "viem/accounts";

const env = process.env;
const message = process.argv[2];
if (!message?.startsWith("Shikigami: I run the agent "))
  throw new Error('usage: sign-listing "<the message from Shikigami\'s List page>"');
const key = env.AGENT_PRIVATE_KEY as `0x${string}` | undefined;
if (!key) throw new Error("AGENT_PRIVATE_KEY isn't set (run setup first)");
const agent = privateKeyToAccount(key);
if (!message.includes(agent.address.toLowerCase()))
  throw new Error(`that message is for another agent; this key is ${agent.address}`);
console.log(await agent.signMessage({ message }));
