import type { WorldBonus } from "./bonus";
import type { OnVerified } from "./checks";

/**
 * What a passed check does, by purpose: a "bonus" check sends the bonus. A "spend" check does
 * nothing by itself: the hire finds it (checkpoint.ts).
 */
export const onWorldVerified =
  (o: { bonus: WorldBonus }): OnVerified =>
  async (c, v) => {
    if (c.purpose === "bonus") return o.bonus.give(c.userId, v);
    return undefined;
  };
