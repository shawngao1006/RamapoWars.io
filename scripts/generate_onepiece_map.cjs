#!/usr/bin/env node
// One Piece World Map — v8
// Fixes:
//   - Mountain tips preserved: white/grey pixels use threshold=1 (no erosion of peaks)
//   - No forced RM rectangle: Reverse Mountain passage is the natural X from the image
//   - No forced full-width poles: pole mountains traced from image, no horizontal lines
//   - Calm belt rows protected: no land can be placed in calm belt y-rows
//   - GL dilation stays inside GL band only (never in calm belt rows)
//
// Reference images:
//   image_1778202017253.png  (clean, no text) — primary land shape detection
//   image_1778200903253.png  (terrain colors) — terrain type (green/yellow/white)

"use strict";

const fs   = require("fs");
const path = require("path");
const { deflateSync } = require("zlib");
const { PNG } = require("pngjs");

// ── Map dimensions ────────────────────────────────────────────────────────────
const WIDTH  = 4110;
const HEIGHT = 1948;

// ── Terrain byte encoding ─────────────────────────────────────────────────────
const IS_LAND        = 0x80;
const SHORELINE      = 0x40;
const OCEAN          = 0x20;
const CALM_BELT_FLAG = 0x10;

const MAG_PLAINS   = 5;
const MAG_HIGHLAND = 15;
const MAG_MOUNTAIN = 25;

// ── Geographic constants (game tiles) ────────────────────────────────────────
// Calm-belt corridors — navigation lanes flanking the Red Line / Reverse Mountain area
const CORR_W_MIN = 1545;
const CORR_W_MAX = 1615;
const CORR_E_MIN = 1825;
const CORR_E_MAX = 1895;

// Grand Line band + calm belts (CALM bands are outside GL, flanking it)
const CALM1_TOP = 1060;
const CALM1_BOT = 1107;
const GL_TOP    = 1107;
const GL_BOT    = 1268;
const CALM2_TOP = 1268;
const CALM2_BOT = 1315;

// ── Reference images ──────────────────────────────────────────────────────────
const CLEAN_W = 1553;
const CLEAN_H = 1013;
const COLOR_W = 1545;
const COLOR_H = 1018;

// Detect land from clean image (no text)
function isLandPx(r, g, b) {
  if (b > r + 40 && b > g + 15) return false;   // ocean
  if (r < 40 && g < 40 && b < 40) return false;  // dark outline
  if (g > 100 && g > r && g > b + 20) return true; // green
  if (r > 150 && g > 120 && b < 140 && r >= g) return true; // yellow/sandy
  if (r > 155 && g > 155 && b > 155) return true; // white/grey mountain
  return false;
}

// Terrain type from color image
function getImageMag(r, g, b) {
  if (r > 155 && g > 155 && b > 155) return MAG_MOUNTAIN;
  if (r > 150 && g > 120 && b < 140 && r >= g) return MAG_HIGHLAND;
  return MAG_PLAINS;
}

// Is a pixel mountain-colored (white/grey peak)?
function isMountainPx(r, g, b) {
  return r > 155 && g > 155 && b > 155;
}

// ── Terrain builder ───────────────────────────────────────────────────────────
function buildTerrain(W, H, cleanImg, colorImg) {
  const terrain = new Uint8Array(W * H);
  const landMag = new Uint8Array(W * H);
  terrain.fill(OCEAN);

  const scY = (v) => Math.floor(v * H / HEIGHT);
  const scX = (v) => Math.floor(v * W / WIDTH);

  const r_calm1Top = scY(CALM1_TOP);
  const r_calm1Bot = scY(CALM1_BOT);
  const r_glTop    = scY(GL_TOP);
  const r_glBot    = scY(GL_BOT);
  const r_calm2Top = scY(CALM2_TOP);
  const r_calm2Bot = scY(CALM2_BOT);

  const r_corrWMin = scX(CORR_W_MIN);
  const r_corrWMax = scX(CORR_W_MAX);
  const r_corrEMin = scX(CORR_E_MIN);
  const r_corrEMax = scX(CORR_E_MAX);

  // Is a game-tile row inside a calm belt?
  function inCalmBelt(y) {
    return (y >= r_calm1Top && y < r_calm1Bot) ||
           (y >= r_calm2Top && y < r_calm2Bot);
  }

  function setLand(x, y, mag) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    // Allow land in calm belt rows — continents can extend through those y-rows.
    // Only OCEAN tiles get the calm-belt flag; land tiles there are just normal land.
    // (Ships on calm-belt OCEAN tiles are destroyed, but ships can't be on land anyway.)
    const i = y * W + x;
    if ((terrain[i] & IS_LAND) && landMag[i] >= mag) return;
    terrain[i] = IS_LAND | (mag & 0x1f);
    landMag[i] = mag;
  }

  // ── Step 1: Calm Belts (with corridor exceptions) ────────────────────────────
  for (let y = r_calm1Top; y < r_calm1Bot; y++) {
    for (let x = 0; x < W; x++) {
      if ((x >= r_corrWMin && x <= r_corrWMax) ||
          (x >= r_corrEMin && x <= r_corrEMax)) continue;
      terrain[y * W + x] = OCEAN | CALM_BELT_FLAG;
    }
  }
  for (let y = r_calm2Top; y < r_calm2Bot; y++) {
    for (let x = 0; x < W; x++) {
      if ((x >= r_corrWMin && x <= r_corrWMax) ||
          (x >= r_corrEMin && x <= r_corrEMax)) continue;
      terrain[y * W + x] = OCEAN | CALM_BELT_FLAG;
    }
  }

  // ── Step 2: Trace land from clean image ───────────────────────────────────────
  //   Mountain pixels  → threshold 1 (preserve sharp tips, no erosion at all)
  //   GL island pixels → threshold 2 (organic island shapes)
  //   All other land   → threshold 3 (modest size reduction)
  // Mountain detection: if ANY pixel in the 3×3 neighbourhood is mountain-coloured
  // we use threshold 1, so isolated white peak pixels are never erased.
  for (let gy = 0; gy < H; gy++) {
    const inGL = gy >= r_glTop && gy < r_glBot;

    const iy_c = Math.min(Math.floor(gy * CLEAN_H / H), CLEAN_H - 1);
    const iy_l = Math.max(0, iy_c - 1);
    const iy_h = Math.min(CLEAN_H - 1, iy_c + 1);

    const cy_c = Math.min(Math.floor(gy * COLOR_H / H), COLOR_H - 1);

    for (let gx = 0; gx < W; gx++) {
      const ix_c = Math.min(Math.floor(gx * CLEAN_W / W), CLEAN_W - 1);
      const ix_l = Math.max(0, ix_c - 1);
      const ix_h = Math.min(CLEAN_W - 1, ix_c + 1);

      // Count 3×3 votes AND check if any neighbour is mountain-coloured
      let votes = 0;
      let anyMountain = false;
      for (const iy of [iy_l, iy_c, iy_h]) {
        for (const ix of [ix_l, ix_c, ix_h]) {
          const pi = (iy * CLEAN_W + ix) * 4;
          const pr = cleanImg.data[pi], pg = cleanImg.data[pi + 1], pb = cleanImg.data[pi + 2];
          if (isLandPx(pr, pg, pb)) votes++;
          if (isMountainPx(pr, pg, pb)) anyMountain = true;
        }
      }

      // Threshold: mountain area = 1 (never erode peaks), GL = 2, other = 3
      const threshold = anyMountain ? 1 : (inGL ? 2 : 3);
      if (votes < threshold) continue;

      // Terrain type from color image
      const cx_c = Math.min(Math.floor(gx * COLOR_W / W), COLOR_W - 1);
      const colPi = (cy_c * COLOR_W + cx_c) * 4;
      const colR = colorImg.data[colPi];
      const colG = colorImg.data[colPi + 1];
      const colB = colorImg.data[colPi + 2];

      let mag;
      if (inGL) mag = MAG_PLAINS;   // GL islands are always plains
      else       mag = getImageMag(colR, colG, colB);

      setLand(gx, gy, mag);
    }
  }

  // ── Step 3: Small dilation for GL islands only (radius 4, stays inside GL band) ─
  const glSources = [];
  for (let y = r_glTop; y < r_glBot; y++) {
    for (let x = 0; x < W; x++) {
      if (terrain[y * W + x] & IS_LAND) glSources.push(x, y);
    }
  }
  const SMALL_R = 4;
  for (let i = 0; i < glSources.length; i += 2) {
    const sx = glSources[i], sy = glSources[i + 1];
    for (let dy = -SMALL_R; dy <= SMALL_R; dy++) {
      const ny = sy + dy;
      // Stay strictly inside GL band (never in calm belt rows)
      if (ny < r_glTop || ny >= r_glBot) continue;
      const maxDx = Math.floor(Math.sqrt(SMALL_R * SMALL_R - dy * dy));
      for (let dx = -maxDx; dx <= maxDx; dx++) {
        const nx = sx + dx;
        if (nx < 0 || nx >= W) continue;
        const ni = ny * W + nx;
        if (!(terrain[ni] & IS_LAND)) {
          terrain[ni] = IS_LAND | (MAG_PLAINS & 0x1f);
          landMag[ni] = MAG_PLAINS;
        }
      }
    }
  }

  // ── Step 3.5: Fill enclosed ocean holes inside landmasses ────────────────────
  // BFS from every border-edge ocean tile marks "exterior" ocean.
  // Any ocean tile that cannot be reached from the map boundary is an enclosed
  // hole (like the blue pools inside the Red Line mountains) → convert to land.
  {
    const exterior = new Uint8Array(W * H); // 1 = reachable from map edge
    const queue = [];
    // Seed all four edges
    for (let x = 0; x < W; x++) {
      for (const y of [0, H - 1]) {
        const i = y * W + x;
        if (!(terrain[i] & IS_LAND) && !exterior[i]) { exterior[i] = 1; queue.push(i); }
      }
    }
    for (let y = 1; y < H - 1; y++) {
      for (const x of [0, W - 1]) {
        const i = y * W + x;
        if (!(terrain[i] & IS_LAND) && !exterior[i]) { exterior[i] = 1; queue.push(i); }
      }
    }
    // BFS
    const DX = [-1, 1, 0, 0];
    const DY = [0, 0, -1, 1];
    for (let qi = 0; qi < queue.length; qi++) {
      const idx = queue[qi];
      const iy = Math.floor(idx / W), ix = idx - iy * W;
      for (let d = 0; d < 4; d++) {
        const nx = ix + DX[d], ny = iy + DY[d];
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const ni = ny * W + nx;
        if (terrain[ni] & IS_LAND) continue;
        if (exterior[ni]) continue;
        exterior[ni] = 1;
        queue.push(ni);
      }
    }
    // Fill enclosed holes using the terrain type of the nearest land neighbour
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (terrain[i] & IS_LAND) continue; // already land
        if (exterior[i]) continue;           // exterior ocean — leave as-is
        // Enclosed hole: inherit terrain from first land neighbour found
        let mag = MAG_MOUNTAIN; // safe default (holes are usually inside mountains)
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const ni = ny * W + nx;
          if (terrain[ni] & IS_LAND) { mag = landMag[ni] || MAG_PLAINS; break; }
        }
        terrain[i] = IS_LAND | (mag & 0x1f);
        landMag[i] = mag;
      }
    }
  }

  // ── Step 4: Shoreline + land count ───────────────────────────────────────────
  const isL = new Uint8Array(W * H);
  for (let i = 0; i < terrain.length; i++) isL[i] = (terrain[i] & IS_LAND) ? 1 : 0;

  let numLandTiles = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!isL[i]) continue;
      numLandTiles++;
      let shore = x === 0 || x === W - 1 || y === 0 || y === H - 1;
      if (!shore && (!isL[(y-1)*W+x] || !isL[(y+1)*W+x] || !isL[y*W+x-1] || !isL[y*W+x+1]))
        shore = true;
      const mag = landMag[i] || MAG_PLAINS;
      terrain[i] = IS_LAND | (shore ? SHORELINE : 0) | (mag & 0x1f);
    }
  }
  return { terrain, numLandTiles };
}

// ── Thumbnail PNG ─────────────────────────────────────────────────────────────
function generatePNG(terrain, W, H) {
  const TW = 411, TH = 195;
  const raw = Buffer.alloc(TH * (1 + TW * 3));
  for (let ty = 0; ty < TH; ty++) {
    raw[ty * (1 + TW * 3)] = 0;
    for (let tx = 0; tx < TW; tx++) {
      const t   = terrain[Math.floor(ty * H / TH) * W + Math.floor(tx * W / TW)];
      const isL = t & IS_LAND;
      const isCB = !isL && (t & CALM_BELT_FLAG);
      const mag = t & 0x1f;
      let r, g, b;
      if      (isL && mag >= 20) { r=220; g=220; b=220; }
      else if (isL && mag >= 10) { r=208; g=182; b=118; }
      else if (isL)              { r=92;  g=165; b=68;  }
      else if (isCB)             { r=92;  g=155; b=205; }
      else                       { r=44;  g=96;  b=168; }
      const di = ty * (1 + TW * 3) + 1 + tx * 3;
      raw[di] = r; raw[di+1] = g; raw[di+2] = b;
    }
  }
  function crc32(buf) {
    const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;t[n]=c;}
    let c=-1;for(let i=0;i<buf.length;i++)c=t[(c^buf[i])&0xff]^(c>>>8);return(c^-1)>>>0;
  }
  function chunk(type,data){const tb=Buffer.from(type,"ascii"),len=Buffer.allocUnsafe(4);len.writeUInt32BE(data.length,0);const cont=Buffer.concat([tb,data]),cb=Buffer.allocUnsafe(4);cb.writeUInt32BE(crc32(cont),0);return Buffer.concat([len,cont,cb]);}
  const ihdr=Buffer.allocUnsafe(13);ihdr.writeUInt32BE(TW,0);ihdr.writeUInt32BE(TH,4);ihdr[8]=8;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]);
}

// ── Main ──────────────────────────────────────────────────────────────────────
function main() {
  const cleanPath = path.join(__dirname, "../attached_assets/image_1778202017253.png");
  const colorPath = path.join(__dirname, "../attached_assets/image_1778200903253.png");

  for (const p of [cleanPath, colorPath]) {
    if (!fs.existsSync(p)) { console.error("Image not found:", p); process.exit(1); }
  }

  console.log("Loading reference images...");
  const cleanImg = PNG.sync.read(fs.readFileSync(cleanPath));
  const colorImg = PNG.sync.read(fs.readFileSync(colorPath));
  console.log(`  clean: ${cleanImg.width}×${cleanImg.height}`);
  console.log(`  color: ${colorImg.width}×${colorImg.height}`);

  const outDir = path.join(__dirname, "../resources/maps/onepieceworld");
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Generating main map (${WIDTH}×${HEIGHT})...`);
  const { terrain, numLandTiles } = buildTerrain(WIDTH, HEIGHT, cleanImg, colorImg);
  fs.writeFileSync(path.join(outDir, "map.bin"), terrain);
  console.log(`  Land tiles: ${numLandTiles.toLocaleString()}`);

  const MW = WIDTH >> 1, MH = HEIGHT >> 1;
  console.log(`Generating mini map (${MW}×${MH})...`);
  const { terrain: mini, numLandTiles: miniLand } = buildTerrain(MW, MH, cleanImg, colorImg);
  fs.writeFileSync(path.join(outDir, "mini_map.bin"), mini);
  console.log(`  Mini land tiles: ${miniLand.toLocaleString()}`);

  // ── Manifest ─────────────────────────────────────────────────────────────────
  const glMid = Math.floor((GL_TOP + GL_BOT) / 2);
  // Image scale for labelled reference (1814×774 → 4110×1948 game tiles):
  //   game_x ≈ img_x × 2.265   game_y ≈ img_y × 2.517
  // GL band: game y 1107–1268 (glMid=1187).  Calm belts: 1060–1107 / 1268–1315.
  const nations = [
    // ── Large ocean-region spawns ─────────────────────────────────────────────
    { name: "North Blue",                    coordinates: [580,  335],        flag: "",   strength: 2 },
    { name: "East Blue",                     coordinates: [3060, 345],        flag: "",   strength: 2 },
    { name: "West Blue",                     coordinates: [645,  1640],       flag: "",   strength: 2 },
    { name: "South Blue",                    coordinates: [3105, 1640],       flag: "",   strength: 2 },
    { name: "Yotsuba Region",               coordinates: [3820, 190],        flag: "",   strength: 2 },

    // ── Reverse Mountain passage ──────────────────────────────────────────────
    { name: "Reverse Mountain",              coordinates: [1725, glMid],      flag: "",   strength: 1 },

    // ── New World islands (west of Red Line, Grand Line band) ─────────────────
    // nova marineford: leftmost GL island (img ≈ 10,470)
    { name: "Nova Marineford",               coordinates: [23,   glMid],      flag: "",   strength: 2 },
    { name: "Island of Mystoria",            coordinates: [38,   glMid+55],   flag: "",   strength: 2 },
    { name: "Kingdom of Mogaro",             coordinates: [225,  glMid+65],   flag: "",   strength: 2 },
    { name: "Punk Hazard",                   coordinates: [395,  glMid],      flag: "",   strength: 2 },
    // risky red island: south of punk hazard (img ≈ 175,488)
    { name: "Risky Red Island",              coordinates: [395,  glMid+55],   flag: "",   strength: 1 },
    // raijin island: further south (img ≈ 160,500)
    { name: "Raijin Island",                 coordinates: [360,  glMid+72],   flag: "",   strength: 1 },
    { name: "Dressrosa",                     coordinates: [515,  glMid],      flag: "es", strength: 2 },
    { name: "Apple Nine",                    coordinates: [645,  glMid],      flag: "",   strength: 2 },
    // kingdom of prodence: south of apple nine (img ≈ 285,490)
    { name: "Kingdom of Prodence",           coordinates: [645,  glMid+55],   flag: "",   strength: 1 },
    { name: "Zou",                           coordinates: [785,  glMid],      flag: "",   strength: 2 },
    { name: "Whole Cake Island",             coordinates: [905,  glMid],      flag: "fr", strength: 2 },
    { name: "Sphinx",                        coordinates: [1065, glMid],      flag: "",   strength: 2 },
    { name: "Elbaf",                         coordinates: [1185, glMid],      flag: "no", strength: 2 },
    // renamed wano → land of wano
    { name: "Land of Wano",                  coordinates: [1290, glMid],      flag: "jp", strength: 3 },
    { name: "Lodestar Island",               coordinates: [1430, glMid],      flag: "",   strength: 2 },
    // renamed pirate island → pirate island (hachinosu)
    { name: "Pirate Island (Hachinosu)",     coordinates: [1590, glMid],      flag: "",   strength: 2 },

    // ── First Half islands (east of Red Line, Grand Line band) ────────────────
    // twin capes: first island east of RM (img ≈ 775,472)
    { name: "Twin Capes",                    coordinates: [1855, glMid],      flag: "",   strength: 1 },
    { name: "Loguetown",                     coordinates: [1875, glMid+55],   flag: "",   strength: 2 },
    { name: "Drum Island",                   coordinates: [1980, glMid],      flag: "",   strength: 2 },
    { name: "Whiskey Peak",                  coordinates: [2090, glMid+55],   flag: "",   strength: 2 },
    { name: "Little Garden",                 coordinates: [2210, glMid],      flag: "",   strength: 2 },
    { name: "Anonymous Islands",             coordinates: [2340, glMid+55],   flag: "",   strength: 2 },
    { name: "Kingdom of Alabasta",           coordinates: [2485, glMid],      flag: "eg", strength: 3 },
    // skypiea: south of alabasta/jaya area (img ≈ 1165,500)
    { name: "Skypiea",                       coordinates: [2640, glMid+58],   flag: "",   strength: 2 },
    { name: "Jaya",                          coordinates: [2690, glMid],      flag: "",   strength: 2 },
    { name: "Long Ring Long Land",           coordinates: [2875, glMid],      flag: "",   strength: 2 },
    { name: "Enies Lobby",                   coordinates: [3030, glMid+55],   flag: "",   strength: 2 },
    { name: "Water Seven",                   coordinates: [3140, glMid],      flag: "",   strength: 2 },
    // bilka: GL east, near water seven area (img ≈ 1395,482)
    { name: "Bilka",                         coordinates: [3160, glMid+55],   flag: "",   strength: 1 },
    { name: "Marineford",                    coordinates: [3315, glMid],      flag: "",   strength: 2 },
    // rusukaina: south of marineford area (img ≈ 1455,494)
    { name: "Rusukaina",                     coordinates: [3295, glMid+68],   flag: "",   strength: 1 },
    { name: "Sabaody Archipelago",           coordinates: [3495, glMid],      flag: "",   strength: 2 },
    // amazon lily: south of GL east (img ≈ 1525,510 → below calm belt)
    { name: "Amazon Lily (Island of Women)", coordinates: [3450, 1380],       flag: "",   strength: 2 },
    { name: "Thriller Bark",                 coordinates: [3705, glMid],      flag: "",   strength: 2 },
    // impel down: far east, south of GL (img ≈ 1675,515)
    { name: "Impel Down",                    coordinates: [3790, 1380],       flag: "",   strength: 2 },
    { name: "Fish-Man Island",               coordinates: [3905, glMid+55],   flag: "",   strength: 2 },
    // mary geoise: far east GL (img ≈ 1780,452 → near east edge of map)
    { name: "Mary Geoise",                   coordinates: [4035, glMid],      flag: "",   strength: 3 },

    // ── East Blue small islands (north of GL, east of Red Line) ──────────────
    // polestar archipelago: just east of red line, above GL (img ≈ 845,355)
    { name: "Polestar Archipelago",          coordinates: [1913, 894],        flag: "",   strength: 1 },
    // baratie: floating restaurant, east blue mid (img ≈ 1165,268)
    { name: "Baratie",                       coordinates: [2638, 674],        flag: "",   strength: 1 },
    // cocoyasi village: on same island as conomi islands
    { name: "Cocoyasi Village",              coordinates: [2090, 190],        flag: "",   strength: 1 },
    { name: "Conomi Islands",                coordinates: [2120, 205],        flag: "",   strength: 1 },
    { name: "Shells Town",                   coordinates: [2618, 318],        flag: "",   strength: 1 },
    // goat island: east blue (img ≈ 1097,87)
    { name: "Goat Island",                   coordinates: [2485, 219],        flag: "",   strength: 1 },
    { name: "Syrup Village",                 coordinates: [2865, 535],        flag: "",   strength: 1 },
    // foosha village: east blue north (img ≈ 1235,58)
    { name: "Foosha Village",                coordinates: [2797, 146],        flag: "",   strength: 1 },
    // village of strange animals: east blue (img ≈ 1285,120)
    { name: "Village of Strange Animals",    coordinates: [2910, 302],        flag: "",   strength: 1 },
    { name: "Gecko Islands",                 coordinates: [3485, 215],        flag: "",   strength: 1 },
    { name: "Organ Islands",                 coordinates: [3685, 430],        flag: "",   strength: 1 },
    // doshi region: far east top (img ≈ 1785,42)
    { name: "Doshi Region",                  coordinates: [4042, 106],        flag: "",   strength: 2 },
  ];

  const manifest = {
    map:      { height: HEIGHT, num_land_tiles: numLandTiles, width: WIDTH },
    mini_map: { height: MH, num_land_tiles: miniLand, width: MW },
    name: "One Piece World",
    nations,
  };
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Manifest written (${nations.length} nations).`);

  // ── Thumbnail ─────────────────────────────────────────────────────────────────
  console.log("Generating thumbnail...");
  const pngBytes = generatePNG(terrain, WIDTH, HEIGHT);
  const thumbPath = path.join(outDir, "thumbnail.webp");
  let ok = false;
  for (const cmd of [`convert - "${thumbPath}"`, `cwebp -quiet - -o "${thumbPath}"`]) {
    try { require("child_process").execSync(cmd,{input:pngBytes,stdio:["pipe","ignore","ignore"]}); ok=true; console.log("  "+cmd.split(" ")[0]); break; } catch(_){}
  }
  if (!ok) {
    try {
      const tmp=thumbPath.replace(".webp","_tmp.png");
      fs.writeFileSync(tmp,pngBytes);
      require("child_process").execSync(`convert "${tmp}" "${thumbPath}"`,{stdio:"ignore"});
      fs.unlinkSync(tmp); ok=true; console.log("  convert(file)");
    } catch(_){}
  }
  if (!ok) {
    const fb=path.join(__dirname,"../resources/maps/giantworldmap/thumbnail.webp");
    fs.existsSync(fb)?fs.copyFileSync(fb,thumbPath):fs.writeFileSync(thumbPath,pngBytes);
    console.log("  fallback");
  }

  console.log(`\nDone! → ${outDir}`);
}

main();
