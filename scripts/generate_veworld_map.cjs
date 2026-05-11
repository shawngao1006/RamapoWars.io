#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

const TARGET_WIDTH = 1200;
const TARGET_HEIGHT = 800;
const MINI_SCALE = 2;

const IS_LAND = 0x80;
const SHORELINE = 0x40;
const OCEAN = 0x20;

function readImage(filePath) {
  return PNG.sync.read(fs.readFileSync(filePath));
}

function samplePixel(png, px, py) {
  const x = Math.min(Math.floor(px), png.width - 1);
  const y = Math.min(Math.floor(py), png.height - 1);
  const idx = (y * png.width + x) * 4;
  return (png.data[idx] + png.data[idx+1] + png.data[idx+2]) / 3;
}

function generateTerrain(png, width, height) {
  const terrain = new Uint8Array(width * height);
  const isLandMap = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x / width) * png.width;
      const py = (y / height) * png.height;
      isLandMap[y * width + x] = samplePixel(png, px, py) > 80 ? 1 : 0;
    }
  }

  let numLandTiles = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (isLandMap[idx] === 1) {
        numLandTiles++;
        let isShoreline = false;
        for (const [nx, ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) {
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || isLandMap[ny*width+nx] === 0) {
            isShoreline = true; break;
          }
        }
        terrain[idx] = IS_LAND | (isShoreline ? SHORELINE : 0) | 1;
      } else {
        terrain[idx] = OCEAN;
      }
    }
  }
  return { terrain, numLandTiles };
}

function main() {
  const imgPath = path.join(__dirname, "../attached_assets/image_1777927439672.png");
  const outDir = path.join(__dirname, "../resources/maps/violetevergardenworld");
  fs.mkdirSync(outDir, { recursive: true });

  const png = readImage(imgPath);
  console.log("Image:", png.width, "x", png.height);

  const { terrain, numLandTiles } = generateTerrain(png, TARGET_WIDTH, TARGET_HEIGHT);
  const miniW = Math.floor(TARGET_WIDTH / MINI_SCALE);
  const miniH = Math.floor(TARGET_HEIGHT / MINI_SCALE);
  const { terrain: miniTerrain, numLandTiles: miniNumLandTiles } = generateTerrain(png, miniW, miniH);

  fs.writeFileSync(path.join(outDir, "map.bin"), Buffer.from(terrain));
  fs.writeFileSync(path.join(outDir, "mini_map.bin"), Buffer.from(miniTerrain));

  console.log("Land tiles:", numLandTiles, "Mini:", miniNumLandTiles);

  const landTiles = [];
  for (let y = 0; y < TARGET_HEIGHT; y++)
    for (let x = 0; x < TARGET_WIDTH; x++)
      if (terrain[y * TARGET_WIDTH + x] & IS_LAND) landTiles.push([x, y]);

  const s1 = landTiles[Math.floor(landTiles.length * 0.15)];
  const s2 = landTiles[Math.floor(landTiles.length * 0.38)];
  const s3 = landTiles[Math.floor(landTiles.length * 0.62)];
  const s4 = landTiles[Math.floor(landTiles.length * 0.85)];

  const manifest = {
    map: { height: TARGET_HEIGHT, num_land_tiles: numLandTiles, width: TARGET_WIDTH },
    mini_map: { height: miniH, num_land_tiles: miniNumLandTiles, width: miniW },
    name: "Violet Evergarden World",
    nations: [
      { coordinates: [s1[0], s1[1]], flag: "de", name: "Leidenschaftlich", strength: 2 },
      { coordinates: [s2[0], s2[1]], flag: "at", name: "Gardarik Empire", strength: 2 },
      { coordinates: [s3[0], s3[1]], flag: "gb", name: "Drossel Kingdom", strength: 2 },
      { coordinates: [s4[0], s4[1]], flag: "fr", name: "Raybeurt Federation", strength: 2 },
    ],
  };

  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log("Spawn points:", s1, s2, s3, s4);
  console.log("Done!");
}
main();
