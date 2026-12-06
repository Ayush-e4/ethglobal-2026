/** The Bazaar's colours and faces, the same as the website's. */
import { loadFont as loadBricolage } from "@remotion/google-fonts/BricolageGrotesque";
import { loadFont as loadDmSans } from "@remotion/google-fonts/DMSans";

export const display = loadBricolage("normal", {
  weights: ["700", "800"],
  subsets: ["latin"],
}).fontFamily;
export const text = loadDmSans("normal", {
  weights: ["500", "700"],
  subsets: ["latin"],
}).fontFamily;

export const C = {
  ground: "#fcfcfe",
  side: "#f5f3fb",
  ink: "#1a1433",
  ink3: "#433d5c",
  muted: "#5f5a78",
  violet: "#5b34e6",
  lavender: "#ece7ff",
  mint: "#dcf5e8",
  mintInk: "#0b5c3a",
  butter: "#fff0c2",
  butterInk: "#6b4a00",
  saffron: "#f2a33a",
  line: "#e6e3f0",
};
