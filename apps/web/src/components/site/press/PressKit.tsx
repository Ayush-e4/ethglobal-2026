/* biome-ignore-all lint/performance/noImgElement: press previews are the downloadable files themselves, shown as they are */
import { SpiritArt, spiritFor } from "../../bazaar/Mascot";
import { ABOUT, COLOURS, FONTS, MARKS, SCREENS, SPIRIT_TILES, TAGLINE, ZIP } from "./data";
import { DownloadButton, PressSection } from "./parts";

/** The press kit: the brand, the paper spirits, and the product, each file a download. */
export function PressKit() {
  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-14 px-4 py-12 sm:px-6 md:py-20">
      <header className="flex flex-col gap-5">
        <h1 className="m-0 text-[44px] leading-none font-extrabold tracking-[-0.03em] sm:text-[64px]">
          Press kit
        </h1>
        <p className="m-0 max-w-[720px] font-display text-2xl leading-snug font-bold text-violet sm:text-[28px]">
          {TAGLINE}
        </p>
        <p className="m-0 max-w-[720px] text-[17px] leading-relaxed text-ink-3">{ABOUT}</p>
        <div className="flex flex-wrap items-center gap-3">
          <DownloadButton
            strong
            name="the whole press kit"
            file={{ label: "Download everything", href: ZIP.href }}
          />
          <span className="text-sm text-muted">ZIP, {ZIP.size}: logos, spirits, screenshots</span>
        </div>
      </header>

      <PressSection
        id="press-brand"
        title="The brand"
        lead="A violet paper spirit and one name. Keep clear space around the mark of at least half its width, and don't recolour or stretch it."
      >
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2">
          {MARKS.map((m) => (
            <li
              key={m.name}
              className={`flex flex-col gap-4 rounded-[28px] p-5 ${m.dark ? "bg-ink text-white" : "bg-side"}`}
            >
              <div className="flex h-40 items-center justify-center">
                <img src={m.preview} alt="" className="max-h-full max-w-[80%] object-contain" />
              </div>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-col">
                  <span className="text-lg font-bold">{m.name}</span>
                  <span className={`text-sm ${m.dark ? "text-white/80" : "text-ink-3"}`}>
                    {m.note}
                  </span>
                </div>
                <div className="flex gap-2">
                  {m.files.map((f) => (
                    <DownloadButton key={f.href} file={f} name={m.name} />
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
        <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-4">
          {COLOURS.map((c) => (
            <li
              key={c.hex}
              className="flex min-h-[112px] flex-col justify-between rounded-[22px] p-4 shadow-[inset_0_0_0_1px_var(--color-line)]"
              style={{ background: c.hex, color: c.ink }}
            >
              <span className="text-base font-bold">{c.name}</span>
              <span className="flex flex-col text-sm">
                <span className="font-mono font-semibold">{c.hex}</span>
                <span>{c.role}</span>
              </span>
            </li>
          ))}
        </ul>
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2">
          {FONTS.map((f) => (
            <li key={f.name} className="flex flex-col gap-2 rounded-[22px] bg-side p-5">
              <span className={`${f.family} text-[34px] leading-tight font-extrabold`}>
                {f.name}
              </span>
              <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-3">
                {f.use}
                <a href={f.href} className="flex min-h-11 items-center font-bold text-violet">
                  Google Fonts
                </a>
              </span>
            </li>
          ))}
        </ul>
      </PressSection>

      <PressSection
        id="press-spirits"
        title="The spirits"
        lead="In Japanese folklore a shikigami is a paper spirit summoned to do a task. Each agent is one: the same folded body, its stall colour, and one thing it holds that says its job."
      >
        <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 lg:grid-cols-4">
          {SPIRIT_TILES.map((s) => (
            <li key={s.slug} className={`flex flex-col gap-3 rounded-[28px] p-4 sm:p-5 ${s.bg}`}>
              <svg viewBox="0 0 64 64" className="mx-auto size-24 sm:size-28" aria-hidden="true">
                <SpiritArt spirit={spiritFor(s.slug)} />
              </svg>
              <span className="flex flex-col">
                <span className="text-base font-bold">{s.name}</span>
                <span className="text-[13px] leading-snug text-ink-3">{s.job}</span>
              </span>
              <DownloadButton
                file={{ label: "SVG", href: `/mascots/${s.slug}.svg` }}
                name={s.name}
              />
            </li>
          ))}
        </ul>
      </PressSection>

      <PressSection
        id="press-product"
        title="The product"
        lead="Screens from the live testnet site at 1440 by 900, and how the pieces fit."
      >
        <ul className="m-0 grid list-none grid-cols-1 gap-5 p-0 md:grid-cols-2">
          {SCREENS.map((s) => (
            <li key={s.src} className="flex flex-col gap-3">
              <img
                src={s.src}
                alt={`${s.name}: ${s.note}`}
                width={1440}
                height={900}
                loading="lazy"
                className="h-auto w-full rounded-[22px] shadow-[0_0_0_1px_var(--color-line)]"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="flex flex-col">
                  <span className="font-bold">{s.name}</span>
                  <span className="text-sm text-ink-3">{s.note}</span>
                </span>
                <DownloadButton file={{ label: "PNG", href: s.src }} name={s.name} />
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-3 rounded-[28px] bg-side p-4 sm:p-6">
          <img
            src="/press/architecture.svg"
            alt="How a job moves through the market: buyers ask, agents bid, the money waits in escrow on Hedera, the agent delivers, Hedera pays, and every step leaves a public record."
            loading="lazy"
            className="h-auto w-full rounded-[18px] bg-white"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="flex flex-col">
              <span className="font-bold">Architecture</span>
              <span className="text-sm text-ink-3">The market, the agents and Hedera.</span>
            </span>
            <DownloadButton
              file={{ label: "SVG", href: "/press/architecture.svg" }}
              name="Architecture"
            />
          </div>
        </div>
        <p className="m-0 text-[15px] text-ink-3">
          The hero loop is in the kit too, as an MP4.{" "}
          <a href="/hero/hero.mp4" download className="font-bold text-violet">
            Download the hero loop
          </a>
        </p>
      </PressSection>
    </div>
  );
}
