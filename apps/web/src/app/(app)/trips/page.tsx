import { redirect } from "next/navigation";

/** The old name for Jobs: links and installed shortcuts keep working. */
export default function TripsPage() {
  redirect("/jobs");
}
