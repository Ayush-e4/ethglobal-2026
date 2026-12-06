import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { MathUtils, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import { onHeroSignal } from "./bus";
import { makeCaption } from "./caption";
import { keepsUp } from "./gate";
import { canvasRect, fitStage, type Rect, stageSquare } from "./layout";
import { animate } from "./motion";
import { makeState } from "./state";
import { makeStory } from "./story";
import { buildWorld, SLIP_HOME } from "./world";

gsap.registerPlugin(ScrollTrigger);

/**
 * The paper scene's engine: a WebGL2 renderer on the hero's canvas, a camera fitted to the
 * stage's spot, one frame loop on GSAP's clock (in step with the story and smooth scrolling), and
 * the good manners: it sleeps when the hero is off-screen or the tab is hidden, checks it's
 * keeping up before it shows itself, and lets go of everything on the way out.
 */

export interface HeroSceneOptions {
  canvas: HTMLCanvasElement;
  section: HTMLElement;
  spot: HTMLElement;
  /** Skip the "is this machine keeping up" check (for testing on slow, software GPUs). */
  force?: boolean;
  /** Called if the GPU drops the scene later (the page falls back to the video). */
  onLost: () => void;
}

const DISTANCE = 8.2;
/** How much scene the stage's spot shows: a little more on phones, so all four spirits fit. */
const sceneHeight = (wide: boolean) => (wide ? 3.05 : 3.8);
const LOOK_AT = new Vector3(0, 0.78, 0.2);
const rectIn = (el: Element, base: DOMRect): Rect => {
  const r = el.getBoundingClientRect();
  return { left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height };
};

export async function startHeroScene(o: HeroSceneOptions) {
  await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 1200))]);
  const { canvas, section, spot } = o;
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
    failIfMajorPerformanceCaveat: !o.force,
  });
  const fine = matchMedia("(pointer: fine)").matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, fine ? 1.75 : 1.5));
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const world = buildWorld();
  scene.add(world.stage);
  const camera = new PerspectiveCamera(30, 1, 0.1, 60);
  const home = new Vector3(0, 1.5, DISTANCE);
  const state = makeState();
  const story = makeStory(state, world);
  const wide = matchMedia("(min-width: 1024px)");

  /** A point on the page (px, canvas-relative) to the scene, on the plane z = z0. */
  const toScene = (px: number, py: number, w: number, h: number, z0: number, out: Vector3) => {
    camera.updateMatrixWorld();
    const v = new Vector3((px / w) * 2 - 1, -(py / h) * 2 + 1, 0.5).unproject(camera);
    v.sub(camera.position).normalize();
    return out.copy(camera.position).addScaledVector(v, (z0 - camera.position.z) / v.z);
  };

  let size = { w: 1, h: 1 };
  let at = { left: 0, top: 0 };
  const caption = makeCaption(section);
  const layout = () => {
    const base = section.getBoundingClientRect();
    const area = rectIn(spot, base);
    const s = stageSquare(area, wide.matches);
    const c = canvasRect(
      { left: 0, top: 0, width: base.width, height: base.height },
      area,
      wide.matches,
    );
    Object.assign(canvas.style, {
      left: `${c.left}px`,
      top: `${c.top}px`,
      width: `${c.width}px`,
      height: `${c.height}px`,
    });
    size = { w: Math.max(1, c.width), h: Math.max(1, c.height) };
    at = { left: c.left, top: c.top };
    renderer.setSize(size.w, size.h, false);
    const local = { ...s, left: s.left - c.left, top: s.top - c.top };
    const units = sceneHeight(wide.matches);
    const fit = fitStage({ ...c, left: 0, top: 0 }, local, units, DISTANCE);
    state.drift = (c.height / Math.max(1, Math.min(s.width, s.height))) * units * 0.5;
    camera.fov = fit.fov;
    camera.aspect = fit.fullWidth / fit.fullHeight;
    camera.setViewOffset(fit.fullWidth, fit.fullHeight, fit.offsetX, fit.offsetY, size.w, size.h);
    camera.position.copy(home);
    camera.lookAt(LOOK_AT);
    camera.updateProjectionMatrix();
    // Where the job slip comes from (behind the box, on wide screens) and where the box is.
    const form = section.querySelector("form");
    const f = form ? rectIn(form, base) : { left: 0, top: 0, width: 0, height: 0 };
    const fx = f.left - c.left;
    const fy = f.top - c.top;
    if (wide.matches && form)
      toScene(fx + f.width - 70, fy + f.height / 2, size.w, size.h, SLIP_HOME.z, state.source);
    else toScene(size.w * 0.1, -size.h * 0.25, size.w, size.h, SLIP_HOME.z, state.source);
    toScene(fx + f.width * 0.4, fy + f.height / 2, size.w, size.h, 1.2, state.input);
    ScrollTrigger.refresh();
  };
  layout();

  // The pointer, gently: the camera leans a touch towards it, and the spirits look at you.
  const pointer = new Vector2();
  const aim = new Vector2();
  const onPointer = (e: PointerEvent) => {
    aim.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
  };
  if (fine) addEventListener("pointermove", onPointer, { passive: true });

  let shown = false;
  const scroll = ScrollTrigger.create({
    trigger: canvas,
    start: "top top",
    end: "bottom top",
    onUpdate: (st) => {
      state.scroll = st.progress;
      canvas.style.opacity = shown ? `${1 - MathUtils.smoothstep(st.progress, 0.45, 0.9)}` : "0";
    },
  });

  const viewer = new Vector3();
  let frames: number[] = [];
  // After it shows, it keeps an eye on itself for a few seconds more (busier moments of the
  // story cost more); if the machine falls behind, the page goes back to the video.
  let watch = 0;
  let last = performance.now();
  let t = 0;
  const frame = () => {
    const now = performance.now();
    const raw = (now - last) / 1000;
    last = now;
    if (frames.length < 90) frames.push(raw * 1000);
    else if (watch > 0 && !o.force) {
      watch--;
      if (!keepsUp(frames)) o.onLost();
      frames = [];
    }
    const dt = Math.min(raw, 1 / 20);
    t += dt;
    pointer.x = MathUtils.damp(pointer.x, aim.x, 2.5, dt);
    pointer.y = MathUtils.damp(pointer.y, aim.y, 2.5, dt);
    camera.position.set(home.x + pointer.x * 0.35, home.y - pointer.y * 0.2, home.z);
    camera.lookAt(LOOK_AT);
    viewer.copy(camera.position).add({ x: pointer.x * 2.5, y: -pointer.y * 1.5, z: 0 } as Vector3);
    animate(world, state, { dt, t, viewer });
    renderer.render(scene, camera);
    caption.set(state.caption);
    caption.place(
      camera,
      world.stage.position.y,
      { ...at, ...size },
      shown ? Number(canvas.style.opacity || 0) : 0,
      !wide.matches,
    );
  };

  // Sleep when nobody can see it.
  let onScreen = true;
  let running = false;
  const wake = () => {
    const should = onScreen && !document.hidden;
    if (should === running) return;
    running = should;
    if (should) {
      last = performance.now();
      gsap.ticker.add(frame);
      if (shown) story.play();
    } else {
      gsap.ticker.remove(frame);
      story.pause();
    }
  };
  const io = new IntersectionObserver(([e]) => {
    onScreen = !!e?.isIntersecting;
    wake();
  });
  io.observe(canvas);
  document.addEventListener("visibilitychange", wake);
  let queued = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(layout);
  });
  ro.observe(section);
  ro.observe(spot);
  wide.addEventListener("change", layout);
  const offSignal = onHeroSignal((s) => shown && story.signal(s));
  const lost = (e: Event) => {
    e.preventDefault();
    o.onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  wake();

  // Is it keeping up? Watch the first second or so of frames before showing anything.
  const ok = await new Promise<boolean>((resolve) => {
    const check = () => {
      if (frames.length >= 60 || o.force) resolve(o.force || keepsUp(frames));
      else setTimeout(check, 200);
    };
    setTimeout(check, 900);
  });

  return {
    ok,
    reveal() {
      shown = true;
      frames = [];
      watch = 4;
      canvas.style.transition = "opacity 900ms cubic-bezier(0.2, 0.8, 0.2, 1)";
      canvas.style.opacity = "1";
      setTimeout(() => {
        canvas.style.transition = "";
      }, 1000);
      story.start();
      if (!running) story.pause();
    },
    dispose() {
      gsap.ticker.remove(frame);
      canvas.style.opacity = "0";
      io.disconnect();
      ro.disconnect();
      cancelAnimationFrame(queued);
      wide.removeEventListener("change", layout);
      document.removeEventListener("visibilitychange", wake);
      removeEventListener("pointermove", onPointer);
      canvas.removeEventListener("webglcontextlost", lost);
      offSignal();
      caption.dispose();
      scroll.kill();
      story.dispose();
      world.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

export type HeroScene = Awaited<ReturnType<typeof startHeroScene>>;
