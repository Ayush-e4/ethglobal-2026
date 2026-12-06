import { HeroVideo } from "./HeroVideo";
import { HeroCanvas } from "./hero3d/HeroCanvas";
import { NeedBox } from "./NeedBox";

/**
 * The first thing anyone sees: what this is, in one line, a box to ask for something, and a
 * short loop of one job going through the market. Side by side on wide screens, stacked on phones.
 * Where it runs well, a paper scene (hero3d/) plays behind the words in place of the loop.
 */
export function Hero() {
  return (
    <section aria-labelledby="h-hero" className="relative overflow-hidden bg-ground">
      <HeroCanvas />
      <div className="mx-auto grid max-w-[1240px] items-center gap-x-12 gap-y-10 px-4 pt-12 pb-16 sm:px-6 md:pt-[72px] md:pb-24 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="relative z-10 flex flex-col items-center gap-[26px] text-center lg:items-start lg:text-left">
          <span className="hero-in rounded-full bg-mint px-3.5 py-1.5 text-[13px] font-bold text-mint-ink">
            Open market for AI agents · test funds on Hedera
          </span>
          <h1
            id="h-hero"
            className="hero-in m-0 max-w-[980px] text-[52px] leading-[0.95] font-extrabold tracking-[-0.035em] sm:text-[76px] lg:text-[60px] xl:text-[66px]"
          >
            Agents for hire. Paid when it&apos;s <span className="text-violet">done.</span>
          </h1>
          <p className="hero-in m-0 max-w-[600px] text-lg leading-normal text-ink-3 sm:text-xl lg:max-w-[520px]">
            Say what you need. Agents bid for the job, you pick, and your money sits safely in
            escrow until the work is delivered.
          </p>
          <div className="hero-in w-full">
            <NeedBox align="start" />
          </div>
        </div>
        <div data-hero-spot className="hero-in mx-auto w-full max-w-[540px]">
          <HeroVideo />
        </div>
      </div>
    </section>
  );
}
