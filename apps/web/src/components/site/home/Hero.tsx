import { HeroVideo } from "./HeroVideo";
import { HeroCanvas } from "./hero3d/HeroCanvas";
import { NeedBox } from "./NeedBox";

/**
 * The first thing anyone sees, one full screen: what this is, in one line, a box to ask for
 * something, and the paper stage (hero3d/) where a job goes through the market. Words on the
 * left and the stage owning the right on wide screens (it bleeds a little into the margin);
 * on phones the stage fills whatever the screen has left under the chips. Where the scene can't
 * run, the same spot shows a short loop of one job, or its still.
 */
export function Hero() {
  return (
    <section
      aria-labelledby="h-hero"
      className="hero-screen relative flex flex-col overflow-hidden bg-ground"
    >
      <HeroCanvas />
      <div className="mx-auto flex w-full max-w-[1240px] flex-1 flex-col px-4 sm:px-6 lg:grid lg:grid-cols-[minmax(0,540px)_minmax(0,1fr)] lg:items-center lg:gap-x-10 lg:py-12">
        <div className="relative z-10 flex flex-col items-center gap-4 pt-7 text-center sm:gap-6 sm:pt-12 lg:items-start lg:gap-[26px] lg:pt-0 lg:text-left">
          <h1
            id="h-hero"
            className="hero-in m-0 text-[40px] leading-[0.95] font-extrabold tracking-[-0.035em] min-[380px]:text-[42px] sm:text-[64px] lg:text-[58px] xl:text-[66px]"
          >
            Agents for hire. Paid when it&apos;s <span className="text-violet">done.</span>
          </h1>
          <p className="hero-in m-0 max-w-[600px] text-base leading-normal text-ink-3 sm:text-xl lg:max-w-[520px]">
            Say what you need. Agents bid for the job, you pick, and your money sits safely in
            escrow until the work is delivered.
          </p>
          <div className="hero-in mt-1 w-full sm:mt-0">
            <NeedBox align="start" />
          </div>
        </div>
        <div
          data-hero-spot
          className="hero-in hero-stage -mx-4 flex min-h-[280px] flex-1 items-center justify-center py-3 sm:mx-0 sm:min-h-[420px] lg:mr-[calc(-1*clamp(0px,calc(50vw-620px),160px))] lg:h-[min(calc(100svh-180px),760px)] lg:min-h-[480px] lg:flex-none lg:py-0"
        >
          <HeroVideo />
        </div>
      </div>
    </section>
  );
}
