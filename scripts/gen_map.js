/**
 * Regenerate the One Piece World map from the reference image.
 * Uses pngjs (pure JS) so no native libs needed.
 * Run: node scripts/gen_map.js
 */
const {PNG} = require('pngjs');
const fs = require('fs');
const path = require('path');

const IS_LAND    = 0x80;
const SHORELINE_B = 0x40;
const OCEAN_B    = 0x20;
const CALM_B     = 0x10;
const MAG_PLAINS   = 5;
const MAG_HIGHLAND = 15;
const MAG_MOUNTAIN = 25;

const MAP_W  = 4110, MAP_H  = 1948;
const MINI_W = 2055, MINI_H = 974;

// --- Load source image ---
console.log('Loading reference image...');
const srcPng = PNG.sync.read(fs.readFileSync('attached_assets/image_1778262660429.png'));
const SRC_W = srcPng.width, SRC_H = srcPng.height;
const srcData = srcPng.data; // RGBA, 4 bytes per pixel
console.log(`  Image: ${SRC_W}x${SRC_H}`);

// --- Bilinear-sampled pixel getter (float coords) ---
function sampleBilinear(fx, fy) {
  const x0 = Math.max(0, Math.min(SRC_W - 2, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(SRC_H - 2, Math.floor(fy)));
  const x1 = x0 + 1, y1 = y0 + 1;
  const dx = fx - x0, dy = fy - y0;
  const w00 = (1 - dx) * (1 - dy), w10 = dx * (1 - dy);
  const w01 = (1 - dx) * dy,       w11 = dx * dy;

  function ch(x, y, c) { return srcData[(y * SRC_W + x) * 4 + c]; }

  const r = w00*ch(x0,y0,0) + w10*ch(x1,y0,0) + w01*ch(x0,y1,0) + w11*ch(x1,y1,0);
  const g = w00*ch(x0,y0,1) + w10*ch(x1,y0,1) + w01*ch(x0,y1,1) + w11*ch(x1,y1,1);
  const b = w00*ch(x0,y0,2) + w10*ch(x1,y0,2) + w01*ch(x0,y1,2) + w11*ch(x1,y1,2);
  return [r + 0.5 | 0, g + 0.5 | 0, b + 0.5 | 0];
}

// --- Pixel classifier (calm belt water handled by y-position below) ---
function classify(r, g, b) {
  // Ocean: dark/medium blue, low R
  if (b > g && b > r && r < 60) return OCEAN_B;
  if (b > g && b > r && r < 90 && g < 155) return OCEAN_B;
  // Light-blue calm belt / coastal water: B dominant, G also > R, elevated R (≈143,190,223)
  if (b > g && b > r && g > r && r > 100) return OCEAN_B;

  // --- Land ---
  const flat = Math.max(r, g, b) - Math.min(r, g, b);
  const brightness = (r + g + b) / 3;

  // Mountain: grey/white — all channels close and bright
  if (flat < 45 && brightness > 120) return IS_LAND | MAG_MOUNTAIN;

  // Plains: clearly green
  if (g > r + 15 && g > b + 40) return IS_LAND | MAG_PLAINS;

  // Highland/desert/sandy
  return IS_LAND | MAG_HIGHLAND;
}

// Calm belt y-ranges in SOURCE image (1013px tall), confirmed by pixel scan
const SRC_CALM_UPPER = { min: 506, max: 527 };
const SRC_CALM_LOWER = { min: 641, max: 660 };

// Apply calm belt to a target map: for all WATER tiles in calm belt y-rows, set CALM_BIT
function applyCalmBelt(terrain, targetW, targetH) {
  // Scale source calm belt row ranges to target dimensions
  const scaleY = SRC_H / targetH;
  const calmRanges = [SRC_CALM_UPPER, SRC_CALM_LOWER].map(r => ({
    min: Math.floor(r.min / scaleY),
    max: Math.ceil(r.max / scaleY),
  }));

  function inCalmRow(y) { return calmRanges.some(r => y >= r.min && y <= r.max); }

  // Pass 1: mark ALL water in calm rows as calm
  for (const { min, max } of calmRanges) {
    for (let y = min; y <= Math.min(max, targetH - 1); y++) {
      const row = y * targetW;
      for (let x = 0; x < targetW; x++) {
        const i = row + x;
        if (!(terrain[i] & IS_LAND)) terrain[i] = CALM_B | OCEAN_B;
      }
    }
  }

  // Pass 2: BFS from outermost water tile in each calm row, staying within calm rows.
  // Reachable tiles = open-ocean calm belt (keep). Unreachable = Reverse Mountain channels (clear).
  const isOpenOcean = new Uint8Array(targetW * targetH);
  const queue = [];
  for (const { min, max } of calmRanges) {
    for (let y = min; y <= Math.min(max, targetH - 1); y++) {
      const row = y * targetW;
      let wFirst = -1, eFirst = -1;
      for (let x = 0; x < targetW; x++) if (!(terrain[row + x] & IS_LAND)) { wFirst = x; break; }
      for (let x = targetW - 1; x >= 0; x--) if (!(terrain[row + x] & IS_LAND)) { eFirst = x; break; }
      for (const seed of [wFirst, eFirst]) {
        if (seed < 0) continue;
        const i = row + seed;
        if (!isOpenOcean[i]) { isOpenOcean[i] = 1; queue.push(i); }
      }
    }
  }
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const y = (i / targetW) | 0, x = i % targetW;
    for (const ni of [i - targetW, i + targetW, i - 1, i + 1]) {
      if (ni < 0 || ni >= targetW * targetH || isOpenOcean[ni] || (terrain[ni] & IS_LAND)) continue;
      if (!inCalmRow((ni / targetW) | 0)) continue;
      isOpenOcean[ni] = 1; queue.push(ni);
    }
  }

  // Clear CALM_B from channel tiles (Reverse Mountain waterways)
  let cleared = 0;
  for (const { min, max } of calmRanges) {
    for (let y = min; y <= Math.min(max, targetH - 1); y++) {
      const row = y * targetW;
      for (let x = 0; x < targetW; x++) {
        const i = row + x;
        if (!(terrain[i] & IS_LAND) && !isOpenOcean[i]) { terrain[i] = OCEAN_B; cleared++; }
      }
    }
  }
  if (cleared > 0) process.stdout.write(` (cleared ${cleared} channel tiles)`);

  return calmRanges;
}

// --- Generate terrain buffer for target dimensions ---
function generateTerrain(targetW, targetH) {
  const scaleX = SRC_W / targetW;
  const scaleY = SRC_H / targetH;
  const terrain = Buffer.alloc(targetW * targetH);

  process.stdout.write(`  Pass 1 (classify ${targetW}x${targetH})...`);
  for (let y = 0; y < targetH; y++) {
    const fy = (y + 0.5) * scaleY - 0.5;
    for (let x = 0; x < targetW; x++) {
      const fx = (x + 0.5) * scaleX - 0.5;
      const [r, g, b] = sampleBilinear(Math.max(0, fx), Math.max(0, fy));
      terrain[y * targetW + x] = classify(r, g, b);
    }
  }
  console.log(' done.');

  process.stdout.write('  Pass 2 (shoreline)...');
  for (let y = 0; y < targetH; y++) {
    const row = y * targetW;
    const prevRow = (y - 1) * targetW;
    const nextRow = (y + 1) * targetW;
    for (let x = 0; x < targetW; x++) {
      const i = row + x;
      if (!(terrain[i] & IS_LAND)) continue;
      if (
        (y > 0          && !(terrain[prevRow + x] & IS_LAND)) ||
        (y < targetH-1  && !(terrain[nextRow + x] & IS_LAND)) ||
        (x > 0          && !(terrain[i - 1]        & IS_LAND)) ||
        (x < targetW-1  && !(terrain[i + 1]        & IS_LAND))
      ) {
        terrain[i] |= SHORELINE_B;
      }
    }
  }
  console.log(' done.');
  return terrain;
}

// --- Detect calm belt y-ranges from terrain ---
function detectCalmRanges(terrain, W, H, threshold = 200) {
  const ranges = [];
  let inRange = false, start = 0;
  for (let y = 0; y < H; y++) {
    let count = 0;
    const row = y * W;
    for (let x = 0; x < W; x++) if (terrain[row + x] & CALM_B) count++;
    if (count > threshold && !inRange) { inRange = true; start = y; }
    else if (count <= threshold && inRange) { inRange = false; ranges.push({min: start, max: y}); }
  }
  if (inRange) ranges.push({min: start, max: H});
  return ranges;
}

// --- Find nearest land tile (BFS ring scan) ---
function findNearestLand(terrain, W, H, cx, cy, maxR = 400) {
  cx = Math.max(0, Math.min(W - 1, cx));
  cy = Math.max(0, Math.min(H - 1, cy));
  if (terrain[cy * W + cx] & IS_LAND) return [cx, cy];
  for (let r = 1; r <= maxR; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (const dy of [-r, r]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H && (terrain[ny * W + nx] & IS_LAND))
          return [nx, ny];
      }
    }
    for (let dy = -r + 1; dy < r; dy++) {
      for (const dx of [-r, r]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H && (terrain[ny * W + nx] & IS_LAND))
          return [nx, ny];
      }
    }
  }
  return null;
}

// === GENERATE ===
console.log('\nGenerating MAIN map...');
const mainTerrain = generateTerrain(MAP_W, MAP_H);

process.stdout.write('Applying calm belt (main)...');
const mainCalmRanges = applyCalmBelt(mainTerrain, MAP_W, MAP_H);
console.log(' done.');
console.log('  Main calm belt rows:', JSON.stringify(mainCalmRanges));

console.log('\nGenerating MINI map...');
const miniTerrain = generateTerrain(MINI_W, MINI_H);
process.stdout.write('Applying calm belt (mini)...');
applyCalmBelt(miniTerrain, MINI_W, MINI_H);
console.log(' done.');

// Count land tiles
let mainLand = 0, miniLand = 0;
for (let i = 0; i < mainTerrain.length; i++) if (mainTerrain[i] & IS_LAND) mainLand++;
for (let i = 0; i < miniTerrain.length; i++) if (miniTerrain[i] & IS_LAND) miniLand++;
console.log(`\nMain land: ${mainLand}, Mini land: ${miniLand}`);

// Write binaries
fs.writeFileSync('resources/maps/onepieceworld/map.bin', mainTerrain);
fs.writeFileSync('resources/maps/onepieceworld/mini_map.bin', miniTerrain);
console.log('\nWrote map.bin and mini_map.bin');

// Fix nation coordinates
const manifestPath = 'resources/maps/onepieceworld/manifest.json';
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
console.log('\nValidating nation coordinates...');
for (const nation of manifest.nations) {
  const [cx, cy] = nation.coordinates;
  const result = findNearestLand(mainTerrain, MAP_W, MAP_H, cx, cy);
  if (!result) {
    console.log(`  WARN: no land for ${nation.name} near (${cx},${cy})`);
  } else if (result[0] !== cx || result[1] !== cy) {
    console.log(`  Moved ${nation.name.padEnd(32)}: (${cx},${cy}) -> (${result[0]},${result[1]})`);
    nation.coordinates = result;
  } else {
    console.log(`  OK    ${nation.name}`);
  }
}
manifest.map.num_land_tiles = mainLand;
manifest.mini_map.num_land_tiles = miniLand;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log('\nManifest updated.');
console.log('\n=== COMPLETE ===');
console.log(`Put these ranges into TerrainMapLoader.ts calmBeltRows: ${JSON.stringify(mainCalmRanges)}`);
