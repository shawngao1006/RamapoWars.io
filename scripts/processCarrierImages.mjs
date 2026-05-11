import { PNG } from "pngjs";
import { readFileSync, writeFileSync } from "fs";

function processGameSprite(inputPath, outputPath) {
  const buf = readFileSync(inputPath);
  const png = PNG.sync.read(buf);
  const { width, height, data } = png;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 10) continue;

    const brightness = (r + g + b) / 3;
    const cyanness = (g + b) / 2 - r;
    const blueness = b - Math.max(r, g);

    // Remove sky/background: very bright white/light area
    if (brightness > 200 && r > 180 && g > 190 && b > 190 && cyanness < 50) {
      data[i + 3] = 0;
      continue;
    }
    // Remove light blue sky
    if (r > 160 && g > 180 && b > 200 && b > r) {
      data[i + 3] = 0;
      continue;
    }
    // Remove cyan water foam
    if (g > 150 && b > 160 && r < 120) {
      data[i + 3] = 0;
      continue;
    }
    // Remove white foam
    if (r > 180 && g > 200 && b > 210) {
      data[i + 3] = 0;
      continue;
    }
  }

  const out = PNG.sync.write(png);
  writeFileSync(outputPath, out);
  console.log(`Wrote ${outputPath}`);
}

function processUiIcon(inputPath, outputPath, blackStaysBlack = false) {
  const buf = readFileSync(inputPath);
  const png = PNG.sync.read(buf);
  const { data } = png;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 10) { data[i + 3] = 0; continue; }

    const brightness = (r + g + b) / 3;

    // Background: near-white
    if (r > 200 && g > 200 && b > 200) {
      data[i + 3] = 0;
      continue;
    }

    // Very dark = black outlines
    if (brightness < 60) {
      if (blackStaysBlack) {
        data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
      } else {
        data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
      }
      continue;
    }

    // Everything else → white
    data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
  }

  const out = PNG.sync.write(png);
  writeFileSync(outputPath, out);
  console.log(`Wrote ${outputPath}`);
}

processGameSprite(
  "attached_assets/image_1775784645357.png",
  "resources/sprites/aircraftcarrier.png"
);

processUiIcon(
  "attached_assets/image_1775784760827.png",
  "resources/images/AircraftCarrierIconWhite.png",
  false
);

processUiIcon(
  "resources/images/VehicleFactoryUnit.png",
  "resources/images/VehicleFactoryIconWhite.png",
  true
);
