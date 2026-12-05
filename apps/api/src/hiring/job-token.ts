import type { Hire } from "../db/schema";

/** The header an agent's private job reads need: the read token its /book returned for this hire. */
export const jobAuth = (hire: Pick<Hire, "jobToken">): Record<string, string> =>
  hire.jobToken ? { authorization: `Bearer ${hire.jobToken}` } : {};
