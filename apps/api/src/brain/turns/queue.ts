/**
 * Where a chat's turns wait their go: at most one runs per chat, the rest wait in order (FIFO).
 *
 * This one lives in the API process: there is one backend process today. If the API ever runs
 * as several processes, the same interface can sit on pg-boss (a singleton queue per chat) or a
 * Postgres advisory lock per chat; the event log would then move to Postgres too. Restarting the
 * process loses the waiting line: their user messages stay saved (Postgres), unanswered.
 */
export interface ChatQueue {
  /**
   * Joins the chat's line; `go` is called when it's this one's turn (at once if nothing runs)
   * and the next starts when its promise settles, however it settles. Returns 0 if it started
   * now, else its place in line (1 = next).
   */
  join(chatId: string, id: string, go: () => Promise<void>): number;
  /** Leaves the line: true if it was waiting (a running one can't leave; stop it instead). */
  leave(chatId: string, id: string): boolean;
}

/** Called when a chat's line changed: the waiting ids, next first. */
export type OnMove = (chatId: string, waiting: string[]) => void;

interface Lane {
  running: string | null;
  line: { id: string; go: () => Promise<void> }[];
}

export function memoryQueue(onMove: OnMove = () => {}): ChatQueue {
  const lanes = new Map<string, Lane>();

  const start = (chatId: string, lane: Lane, id: string, go: () => Promise<void>) => {
    lane.running = id;
    let run: Promise<void>;
    try {
      run = go();
    } catch (err) {
      run = Promise.reject(err);
    }
    // A turn that fails never holds up the chat: the next one starts either way.
    void run
      .catch(() => {})
      .finally(() => {
        lane.running = null;
        const next = lane.line.shift();
        if (!next) {
          lanes.delete(chatId);
          return;
        }
        onMove(
          chatId,
          lane.line.map((j) => j.id),
        );
        start(chatId, lane, next.id, next.go);
      });
  };

  return {
    join(chatId, id, go) {
      let lane = lanes.get(chatId);
      if (!lane) {
        lane = { running: null, line: [] };
        lanes.set(chatId, lane);
      }
      if (lane.running === null && lane.line.length === 0) {
        start(chatId, lane, id, go);
        return 0;
      }
      lane.line.push({ id, go });
      return lane.line.length;
    },
    leave(chatId, id) {
      const lane = lanes.get(chatId);
      const i = lane?.line.findIndex((j) => j.id === id) ?? -1;
      if (!lane || i < 0) return false;
      lane.line.splice(i, 1);
      onMove(
        chatId,
        lane.line.map((j) => j.id),
      );
      return true;
    },
  };
}
