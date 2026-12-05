"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { BooksView } from "@/lib/books";

/** The agent's public books, or null while loading and for an agent that keeps none. */
export function useBooks(address: string): BooksView | null {
  const [b, setB] = useState<BooksView | null>(null);
  useEffect(() => {
    api<BooksView>(`/market/agents/${address}/books`)
      .then(setB)
      .catch(() => setB(null)); // no books: the page stays as it is
  }, [address]);
  return b;
}
