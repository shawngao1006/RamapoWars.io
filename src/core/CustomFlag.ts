import { Cosmetics } from "./CosmeticSchemas";

const ANIMATION_DURATIONS: Record<string, number> = {
  "bright-rainbow": 4000,
  "copper-glow": 3000,
  "gold-glow": 3000,
  "lava": 6000,
  "neon": 3000,
  "rainbow": 4000,
  "silver-glow": 3000,
  "water": 6200,
};

// Built-in fallback so custom flags render without cosmetics data
const BUILTIN_LAYER_NAMES: Record<string, string> = {
  a: "center_circle",
  b: "center_hline",
  c: "center_vline",
  d: "center_star",
  e: "center_flower",
  f: "flower_tl",
  g: "flower_tc",
  h: "flower_tr",
  i: "diag_br",
  j: "diag_bl",
  k: "frame",
  l: "full",
  m: "triangle_tl",
  n: "triangle_bl",
  o: "triangle_tr",
  p: "triangle_br",
  q: "half_l",
  r: "half_r",
  s: "half_t",
  t: "half_b",
  u: "mini_tr_bl",
  v: "mini_tr_br",
  w: "mini_tr_tl",
  x: "mini_tr_tr",
  y: "triangle_t",
  z: "triangle_l",
  aa: "triangle_b",
  ab: "triangle_r",
  ac: "tricolor_l",
  ad: "tricolor_c",
  ae: "tricolor_r",
  af: "tricolor_t",
  ag: "tricolor_m",
  ah: "tricolor_b",
};

const BUILTIN_COLORS: Record<string, string> = {
  a: "#ff0000",
  b: "#ffa500",
  c: "#ffff00",
  d: "#008000",
  e: "#00ffff",
  f: "#0000ff",
  g: "#000000",
  h: "#ffffff",
  i: "#800080",
  j: "#ff69b4",
  k: "#a52a2a",
  l: "#808080",
  m: "#20b2aa",
  n: "#ff6347",
  o: "#4682b4",
  p: "#90ee90",
  q: "#8b0000",
  r: "#191970",
  s: "#ffd700",
  t: "#add8e6",
  u: "#f5f5dc",
  v: "#ffb6c1",
  w: "#708090",
  x: "#00ff7f",
  y: "#dc143c",
};

// TODO: Pass in cosmetics as a parameter when
// remote cosmetics are implemented for custom flags
export function renderPlayerFlag(
  flag: string | undefined,
  target: HTMLElement,
  cosmetics: Cosmetics | undefined = undefined,
) {
  if (!flag?.startsWith("!")) return;

  const code = flag.slice("!".length);
  const layers = code.split("_").map((segment) => {
    const [layerKey, colorKey] = segment.split("-");
    // eslint-disable-next-line sort-keys
    return { layerKey, colorKey };
  });

  target.innerHTML = "";
  target.style.overflow = "hidden";
  target.style.position = "relative";
  target.style.aspectRatio = "3/4";

  for (const { layerKey, colorKey } of layers) {
    const layerName =
      cosmetics?.flag?.layers[layerKey]?.name ??
      BUILTIN_LAYER_NAMES[layerKey] ??
      layerKey;

    const mask = `/flags/custom/${layerName}.svg`;

    const layer = document.createElement("div");
    layer.style.position = "absolute";
    layer.style.top = "0";
    layer.style.left = "0";
    layer.style.width = "100%";
    layer.style.height = "100%";

    const colorValue =
      cosmetics?.flag?.color[colorKey]?.color ??
      BUILTIN_COLORS[colorKey] ??
      colorKey;

    const isSpecial =
      !colorValue.startsWith("#") &&
      !/^([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(colorValue);

    if (isSpecial) {
      const duration = ANIMATION_DURATIONS[colorValue] ?? 5000;
      const now = performance.now();
      const offset = now % duration;
      if (!duration) console.warn(`No animation duration for: ${colorValue}`);
      layer.classList.add(`flag-color-${colorValue}`);
      layer.style.animationDelay = `-${offset}ms`;
    } else {
      layer.style.backgroundColor = colorValue;
    }

    layer.style.maskImage = `url(${mask})`;
    layer.style.maskRepeat = "no-repeat";
    layer.style.maskPosition = "center";
    layer.style.maskSize = "contain";

    layer.style.webkitMaskImage = `url(${mask})`;
    layer.style.webkitMaskRepeat = "no-repeat";
    layer.style.webkitMaskPosition = "center";
    layer.style.webkitMaskSize = "contain";

    target.appendChild(layer);
  }
}
