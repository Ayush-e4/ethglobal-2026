"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { startDemo } from "@/lib/start-job";

/** "Try the demo", as on the login page: a demo session, then straight into the chat. */
export function DemoButton({
  className,
  label = "Try the demo",
  short,
}: {
  className: string;
  label?: string;
  /** A shorter label for phones up to 430px wide, so the header fits on one row. */
  short?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        setFailed(false);
        try {
          router.push(await startDemo());
        } catch {
          // The API is down or busy: the login page explains it properly.
          setFailed(true);
          setBusy(false);
          router.push("/login");
        }
      }}
    >
      {busy ? (
        "Opening…"
      ) : failed ? (
        "Try again"
      ) : short ? (
        <>
          <span className="min-[431px]:hidden">{short}</span>
          <span className="hidden min-[431px]:inline">{label}</span>
        </>
      ) : (
        label
      )}
    </button>
  );
}
