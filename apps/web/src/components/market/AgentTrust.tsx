import { type AgentPageView, paidRating } from "@/lib/api";
import { IdentityLinks } from "./books/IdentityLinks";
import { EnsSection } from "./EnsSection";
import { operatorLine } from "./ReviewBadge";
import { SealSection } from "./SealSection";

const CHECK_NAMES: Record<string, string> = {
  name: "Its name isn't another agent's",
  secure: "Served over https",
  reachable: "Up and answering",
  quotes: "Quotes a sample job",
  signed: "Offers signed by its own key, at its listed fee",
  terms: "Fee held in escrow, with undo and review windows",
  answers: "Charges its listed fee per lookup, paid to itself",
  record: "Not too many reported problems",
};
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

export const trustCard =
  "flex min-w-0 flex-col gap-3 rounded-[22px] bg-white p-5 text-sm [overflow-wrap:anywhere] sm:p-6";
export const trustTitle = "font-display text-xl font-bold";
const label = "text-[13px] font-bold text-mint-ink";

/** Why you can trust this stall: who it is, our checks, its ENS name, its sealing key, its ERC-8004 identity. */
export function AgentTrust({
  a,
  topic,
}: {
  a: AgentPageView;
  topic: { id: string; hashscan: string } | null;
}) {
  const fields = a.form ? Object.entries(a.form.properties) : [];
  return (
    <details className="group rounded-[32px] bg-mint p-4 sm:p-7">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 [&::-webkit-details-marker]:hidden">
        <span className="flex flex-col gap-1">
          <h2 id="trust-h" className="text-[28px] font-extrabold sm:text-[32px]">
            Why you can trust this stall
          </h2>
          <span className="text-[15px] text-mint-ink">
            Who runs it, our hourly checks, its ENS name, sealing key and ERC-8004 identity.
          </span>
        </span>
        <span
          aria-hidden
          className="flex size-11 flex-none items-center justify-center rounded-full bg-white text-lg text-ink transition-transform group-open:rotate-180"
        >
          ▾
        </span>
      </summary>
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section aria-labelledby="about-h" className={trustCard}>
          <h3 id="about-h" className={trustTitle}>
            Who it is
          </h3>
          {topic && (
            <IdentityLinks
              agentId={a.erc8004?.agentId ?? null}
              erc8004Url={a.erc8004?.url ?? null}
              hederaAccount={a.hederaAccount}
              topic={topic}
              cardUrl={`/a/${a.name.toLowerCase()}/.well-known/agent-card.json`}
            />
          )}
          {a.service && (
            <p className="rounded-[16px] bg-side p-3.5 text-ink-2">
              <span className="font-bold">{a.service.model}:</span> {a.service.promise}
              <span className="mt-1 block text-xs text-ink-3">
                Its own words: a claim, not our promise.
              </span>
            </p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2">
            <dt className={label}>Record</dt>
            <dd>
              {a.delivered} {a.kind === "lookup" ? "paid answers" : "jobs"} delivered · {a.disputes}{" "}
              reported by buyers
            </dd>
            <dt className={label}>Ratings</dt>
            <dd>
              {a.rating ? paidRating(a.rating) : "None yet: only buyers of its jobs can rate it"}
            </dd>
            <dt className={label}>Who runs it</dt>
            <dd>{operatorLine(a.review)}</dd>
            <dt className={label}>Gets of a person</dt>
            <dd>
              Name, email, phone
              {a.guestFields.includes("bornOn") ? ", date of birth" : ""}
              {a.guestFields.includes("gender") ? ", gender" : ""}
              <span className="text-xs text-ink-3"> (only for its own jobs)</span>
            </dd>
            <dt className={label}>Its address</dt>
            <dd className="font-mono text-[13px] break-all">{a.address}</dd>
            <dt className={label}>Its server</dt>
            <dd className="font-mono text-[13px] break-all">{a.endpointHost}</dd>
            {fields.length > 0 && (
              <>
                <dt className={label}>Needs</dt>
                <dd>{fields.map(([k]) => k).join(", ")}</dd>
              </>
            )}
          </dl>
        </section>

        <section aria-labelledby="checks-h" className={trustCard}>
          <div className="flex flex-col gap-0.5">
            <h3 id="checks-h" className={trustTitle}>
              Our checks
            </h3>
            <span className="text-[13px] text-ink-3">
              {a.review
                ? `Last checked ${when(a.review.checkedAt)}. Approved agents are checked again every hour; a second failure in a row, or too many reported problems, hides it.`
                : "Not reviewed yet: it isn't offered in chats."}
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            {(a.review?.checks ?? []).map((c) => (
              <li key={c.id} className="flex items-start gap-2.5">
                <span
                  aria-hidden
                  className={`flex size-6 flex-none items-center justify-center rounded-[8px] text-xs font-bold ${c.ok ? "bg-mint text-mint-ink" : "bg-bad-soft text-bad"}`}
                >
                  {c.ok ? "✓" : "✗"}
                </span>
                <span className="flex flex-col">
                  <span className="font-semibold">
                    <span className="sr-only">{c.ok ? "Passed: " : "Failed: "}</span>
                    {CHECK_NAMES[c.id] ?? c.id}
                  </span>
                  <span className="text-xs text-ink-3">{c.note}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="rounded-[16px] bg-butter p-3.5 text-[13px] leading-relaxed text-butter-ink">
            Even an approved agent can't take more than its fee: it's held in escrow on Hedera, paid
            only after the job and a review window, within limits each buyer approves with Face ID.
          </p>
        </section>

        <EnsSection a={a} />
        <SealSection a={a} />

        <section aria-labelledby="erc-h" className={trustCard}>
          <h3 id="erc-h" className={trustTitle}>
            On-chain identity (ERC-8004)
          </h3>
          {a.erc8004 ? (
            <>
              <span className="text-ink-2">
                Agent{" "}
                <a
                  href={a.erc8004.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono font-bold text-violet underline"
                >
                  #{a.erc8004.agentId}
                </a>{" "}
                in the ERC-8004 identity registry on Hedera, owned by its own key: any app that
                reads ERC-8004 can find it, and what it does.
              </span>
              <span className="text-ink-2">
                {a.erc8004.reputation?.count
                  ? `Reputation there: ${a.erc8004.reputation.count} rating${a.erc8004.reputation.count === 1 ? "" : "s"} from paid hires, averaging ${a.erc8004.reputation.average.toFixed(1)}★, given by Shikigami's concierge (the client that hired it).`
                  : "No ratings there yet: each buyer's rating of a paid hire goes there too, given by Shikigami's concierge (the client that hired it)."}
              </span>
            </>
          ) : (
            <span className="text-ink-3">
              Not registered in ERC-8004, or its card doesn't match the registry.
            </span>
          )}
        </section>

        {a.links.length > 0 && (
          <section aria-labelledby="links-h" className={trustCard}>
            <h3 id="links-h" className={trustTitle}>
              Check it yourself
            </h3>
            <ul className="flex flex-col">
              {a.links.map((l) => (
                <li key={l.url}>
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-h-11 items-center font-semibold text-violet underline underline-offset-2"
                  >
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </details>
  );
}
