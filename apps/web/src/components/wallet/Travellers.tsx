"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type Traveller } from "@/lib/api";
import { friendly } from "@/lib/errors";
import { SectionRetry } from "../LoadError";
import { TravellerForm } from "../travellers/TravellerForm";

const small =
  "h-8 max-md:h-11 rounded-[12px] border-2 border-line bg-white px-3 text-xs font-semibold";

/** Your saved people (up to 5): who a job can be for. Add, change, remove. */
export function Travellers() {
  const [list, setList] = useState<Traveller[] | null>(null);
  const [max, setMax] = useState(5);
  const [editing, setEditing] = useState<Traveller | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<{ travellers: Traveller[]; max: number }>("/travellers")
        .then((r) => {
          setList(r.travellers);
          setMax(r.max);
          setLoadError(null);
        })
        .catch((err) => setLoadError(friendly(err, "Couldn't load your saved people."))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!list)
    return loadError ? (
      <SectionRetry label="Saved people" error={loadError} onRetry={load} />
    ) : null;

  const remove = async (t: Traveller) => {
    setError(null);
    await api(`/travellers/${t.id}`, { method: "DELETE" }).catch((err) =>
      setError(friendly(err, `Couldn't remove ${t.firstName}. Try again.`)),
    );
    void load();
  };

  return (
    <section
      id="travellers"
      aria-label="Saved people"
      className="flex flex-col gap-3 rounded-[24px] bg-side p-4 text-sm"
    >
      <div className="flex flex-col gap-1">
        <span className="font-display text-xl font-bold">Saved people</span>
        <span className="text-ink-3">
          Who a job can be for, up to {max}. A job sends the chosen one's details only to the agent
          you hire, and only the parts it needs. Each gets their own emails about it; you get a copy
          at your email above.
        </span>
      </div>
      {list.length > 0 && (
        <ul className="flex flex-col divide-y divide-line rounded-[14px] border-2 border-line">
          {list.map((t) =>
            editing !== "new" && editing?.id === t.id ? (
              <li key={t.id} className="p-3">
                <TravellerForm
                  editing={t}
                  onSaved={() => {
                    setEditing(null);
                    void load();
                  }}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
              >
                <span className="flex flex-col">
                  <span className="font-semibold">
                    {t.firstName} {t.lastName}
                    {t.isSelf && (
                      <span className="ml-1.5 text-xs font-normal text-muted">(me)</span>
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {t.email} · {t.phone}
                  </span>
                </span>
                <span className="flex gap-2">
                  <button type="button" onClick={() => setEditing(t)} className={small}>
                    Change
                  </button>
                  <button type="button" onClick={() => remove(t)} className={`${small} text-bad`}>
                    Remove
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      {editing === "new" ? (
        <TravellerForm
          firstOne={list.length === 0}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        list.length < max && (
          <button type="button" onClick={() => setEditing("new")} className={`${small} self-start`}>
            + Add a person
          </button>
        )
      )}
      {error && (
        <p role="alert" className="text-bad">
          {error}
        </p>
      )}
    </section>
  );
}
