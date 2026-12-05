"use client";

import { useEffect } from "react";
import { useSession } from "@/lib/session";
import { syncTimezone } from "@/lib/timezone";

/** Once someone is signed in, tells the API this device's timezone if it has none or another. */
export function TimezoneSync() {
  const { me } = useSession();
  const signedIn = !!me;
  useEffect(() => {
    if (signedIn) void syncTimezone();
  }, [signedIn]);
  return null;
}
