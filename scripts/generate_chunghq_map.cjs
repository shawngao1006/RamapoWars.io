#!/usr/bin/env node
// Map generation script for Chung Building map
// Converts black/white PNG to game binary format

const fs = require("fs");
const path = require("path");
const { PNG } = require("pngjs");

const TARGET_WIDTH = 1875;
const TARGET_HEIGHT = 1000;
const MINI_SCALE = 2; // mini_map is half size

const IS_LAND = 0x80;
const SHORELINE = 0x40;
const OCEAN = 0x20;

function readImage(filePath) {
  const data = fs.readFileSync(filePath);
  const png = PNG.sync.read(data);
  return png;
}

function samplePixel(png, px, py) {
  const x = Math.min(Math.floor(px), png.width - 1);
  const y = Math.min(Math.floor(py), png.height - 1);
  const idx = (y * png.width + x) * 4;
  const r = png.data[idx];
  const g = png.data[idx + 1];
  const b = png.data[idx + 2];
  return (r + g + b) / 3;
}

function isLandPixel(brightness) {
  return brightness > 100;
}

function generateTerrain(png, width, height) {
  const terrain = new Uint8Array(width * height);
  const isLandMap = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x / width) * png.width;
      const py = (y / height) * png.height;
      const brightness = samplePixel(png, px, py);
      const land = isLandPixel(brightness);
      isLandMap[y * width + x] = land ? 1 : 0;
    }
  }

  let numLandTiles = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const land = isLandMap[idx] === 1;

      if (land) {
        numLandTiles++;
        let isShoreline = false;
        const neighbors = [
          [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
            isShoreline = true;
            break;
          }
          if (isLandMap[ny * width + nx] === 0) {
            isShoreline = true;
            break;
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
  const imgPath = path.join(__dirname, "../attached_assets/image_1775598434841.png");
  const outDir = path.join(__dirname, "../resources/maps/chunghq");

  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  console.log("Reading image...");
  const png = readImage(imgPath);
  console.log(`Image size: ${png.width}x${png.height}`);

  console.log(`Generating main map ${TARGET_WIDTH}x${TARGET_HEIGHT}...`);
  const { terrain, numLandTiles } = generateTerrain(png, TARGET_WIDTH, TARGET_HEIGHT);

  const miniWidth = Math.floor(TARGET_WIDTH / MINI_SCALE);
  const miniHeight = Math.floor(TARGET_HEIGHT / MINI_SCALE);
  console.log(`Generating mini map ${miniWidth}x${miniHeight}...`);
  const { terrain: miniTerrain, numLandTiles: miniNumLandTiles } = generateTerrain(png, miniWidth, miniHeight);

  fs.writeFileSync(path.join(outDir, "map.bin"), Buffer.from(terrain));
  fs.writeFileSync(path.join(outDir, "mini_map.bin"), Buffer.from(miniTerrain));

  console.log(`Land tiles: ${numLandTiles}, Mini land tiles: ${miniNumLandTiles}`);

  // Sample some land tile coordinates for nation spawn points
  const landTiles = [];
  for (let y = 0; y < TARGET_HEIGHT; y++) {
    for (let x = 0; x < TARGET_WIDTH; x++) {
      if (terrain[y * TARGET_WIDTH + x] & IS_LAND) {
        landTiles.push([x, y]);
      }
    }
  }

  // Pick four spread-out spawn points
  const spawn1 = landTiles[Math.floor(landTiles.length * 0.15)];
  const spawn2 = landTiles[Math.floor(landTiles.length * 0.38)];
  const spawn3 = landTiles[Math.floor(landTiles.length * 0.62)];
  const spawn4 = landTiles[Math.floor(landTiles.length * 0.85)];

  const manifest = {
    map: {
      height: TARGET_HEIGHT,
      num_land_tiles: numLandTiles,
      width: TARGET_WIDTH,
    },
    mini_map: {
      height: miniHeight,
      num_land_tiles: miniNumLandTiles,
      width: miniWidth,
    },
    name: "Chung HQ",
    nations: [
      {
        coordinates: [spawn1[0], spawn1[1]],
        flag: "kr",
        name: "Ms. Chung",
        strength: 3,
      },
      {
        coordinates: [spawn2[0], spawn2[1]],
        flag: "kp",
        name: "Jayden Shin",
        strength: 2,
      },
      {
        coordinates: [spawn3[0], spawn3[1]],
        flag: "de",
        name: "James Cunningham",
        strength: 2,
      },
      {
        coordinates: [spawn4[0], spawn4[1]],
        flag: "ie",
        name: "Oran Crowe",
        strength: 2,
      },
    ],
  };

  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );

  // Copy the source PNG as the thumbnail (convert to webp later)
  // For now, copy the PNG and rename — webpack will handle it
  // We'll use the PNG directly since webp conversion needs additional tooling
  console.log("Files generated:");
  console.log(`  ${outDir}/map.bin (${terrain.length} bytes)`);
  console.log(`  ${outDir}/mini_map.bin (${miniTerrain.length} bytes)`);
  console.log(`  ${outDir}/manifest.json`);
  console.log("\nSpawn points:");
  console.log(`  Ms. Chung: [${spawn1}]`);
  console.log(`  Jayden Shin: [${spawn2}]`);
  console.log("\nDone!");
}

main();
