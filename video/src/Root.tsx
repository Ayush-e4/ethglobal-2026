import { Composition } from "remotion";
import { Hero } from "./Hero";
import { LANDSCAPE, SQUARE } from "./layout";
import { FPS, LENGTH } from "./timing";

/** The hero loop: a square cut for the home page, wide cuts for the press kit and the demo video. */
export function Root() {
  return (
    <>
      <Composition
        id="Hero"
        component={Hero}
        durationInFrames={LENGTH}
        fps={FPS}
        width={1600}
        height={900}
        defaultProps={{ layout: LANDSCAPE }}
      />
      <Composition
        id="HeroWide"
        component={Hero}
        durationInFrames={LENGTH}
        fps={FPS}
        width={1920}
        height={1080}
        defaultProps={{ layout: LANDSCAPE, scale: 1.2 }}
      />
      <Composition
        id="HeroSquare"
        component={Hero}
        durationInFrames={LENGTH}
        fps={FPS}
        width={1080}
        height={1080}
        defaultProps={{ layout: SQUARE }}
      />
    </>
  );
}
