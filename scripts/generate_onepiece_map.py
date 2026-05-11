"""
Regenerate the One Piece World map.bin and mini_map.bin from the reference image.
Usage: python3 scripts/generate_onepiece_map.py
"""
from PIL import Image
import json
import math

MAP_W, MAP_H = 4110, 1948
MINI_W, MINI_H = 2055, 974

IS_LAND    = 0x80
SHORELINE_B = 0x40
OCEAN_B    = 0x20
CALM_B     = 0x10

MAG_PLAINS   = 5
MAG_HIGHLAND = 15
MAG_MOUNTAIN = 25


def classify(r, g, b):
    """Return (byte) for this pixel."""
    # Calm belt: bright light-blue distinct from regular ocean
    if r > 110 and g > 170 and b > 200:
        return CALM_B | OCEAN_B

    # Ocean: dark/medium blue, R < 60
    if b > g and b > r and r < 60:
        return OCEAN_B

    # Also ocean if still blue-dominant with moderate R (coastal anti-alias)
    if b > g and b > r and r < 90 and g < 155:
        return OCEAN_B

    # --- Land ---
    flat = max(r, g, b) - min(r, g, b)
    brightness = (r + g + b) // 3

    # Mountain: grey/white — all channels similar and bright
    if flat < 45 and brightness > 120:
        return IS_LAND | MAG_MOUNTAIN

    # Plains: clearly green
    if g > r + 15 and g > b + 40:
        return IS_LAND | MAG_PLAINS

    # Highland: yellowish/tan/brownish
    return IS_LAND | MAG_HIGHLAND


def generate_terrain(img, target_w, target_h):
    print(f"  Scaling image to {target_w}x{target_h}...")
    scaled = img.resize((target_w, target_h), Image.LANCZOS)
    pixels = list(scaled.getdata())          # list of (R,G,B) tuples

    terrain = bytearray(target_w * target_h)

    print("  Pass 1: classifying pixels...")
    for i, (r, g, b) in enumerate(pixels):
        terrain[i] = classify(r, g, b)

    print("  Pass 2: setting SHORELINE bits...")
    W, H = target_w, target_h
    # Iterate over water tiles; mark adjacent land tiles as shoreline
    for y in range(H):
        for x in range(W):
            i = y * W + x
            if terrain[i] & IS_LAND:
                continue
            for ny, nx in ((y-1, x), (y+1, x), (y, x-1), (y, x+1)):
                if 0 <= ny < H and 0 <= nx < W:
                    ni = ny * W + nx
                    if terrain[ni] & IS_LAND:
                        terrain[ni] |= SHORELINE_B

    return terrain


def detect_calm_ranges(terrain, W, H, threshold=200):
    ranges = []
    in_range = False
    start = 0
    for y in range(H):
        count = sum(1 for x in range(W) if terrain[y * W + x] & CALM_B)
        if count > threshold and not in_range:
            in_range = True
            start = y
        elif count <= threshold and in_range:
            in_range = False
            ranges.append({"min": start, "max": y})
    if in_range:
        ranges.append({"min": start, "max": H})
    return ranges


def find_nearest_land(terrain, W, H, cx, cy, max_r=400):
    """Return (x, y) of nearest land tile to (cx, cy), or None."""
    cx = max(0, min(W - 1, cx))
    cy = max(0, min(H - 1, cy))
    if terrain[cy * W + cx] & IS_LAND:
        return (cx, cy)
    for r in range(1, max_r + 1):
        # Check ring of radius r
        for dx in range(-r, r + 1):
            for dy in (-r, r):
                nx, ny = cx + dx, cy + dy
                if 0 <= nx < W and 0 <= ny < H and (terrain[ny * W + nx] & IS_LAND):
                    return (nx, ny)
        for dy in range(-r + 1, r):
            for dx in (-r, r):
                nx, ny = cx + dx, cy + dy
                if 0 <= nx < W and 0 <= ny < H and (terrain[ny * W + nx] & IS_LAND):
                    return (nx, ny)
    return None


def main():
    print("Loading reference image...")
    img = Image.open("attached_assets/image_1778262660429.png").convert("RGB")
    print(f"  Image size: {img.width}x{img.height}")

    print("\nGenerating MAIN map...")
    main_terrain = generate_terrain(img, MAP_W, MAP_H)

    print("\nGenerating MINI map...")
    mini_terrain = generate_terrain(img, MINI_W, MINI_H)

    # Count land tiles
    main_land = sum(1 for b in main_terrain if b & IS_LAND)
    mini_land = sum(1 for b in mini_terrain if b & IS_LAND)
    print(f"\nMain land tiles: {main_land}")
    print(f"Mini land tiles: {mini_land}")

    # Detect calm belt y-ranges
    calm_ranges = detect_calm_ranges(main_terrain, MAP_W, MAP_H)
    print(f"Detected calm belt ranges: {calm_ranges}")

    # Write binaries
    print("\nWriting map.bin...")
    with open("resources/maps/onepieceworld/map.bin", "wb") as f:
        f.write(bytes(main_terrain))

    print("Writing mini_map.bin...")
    with open("resources/maps/onepieceworld/mini_map.bin", "wb") as f:
        f.write(bytes(mini_terrain))

    # Update manifest — fix nation coordinates to nearest land
    print("\nValidating nation coordinates...")
    with open("resources/maps/onepieceworld/manifest.json") as f:
        manifest = json.load(f)

    for nation in manifest["nations"]:
        cx, cy = nation["coordinates"]
        result = find_nearest_land(main_terrain, MAP_W, MAP_H, cx, cy)
        if result is None:
            print(f"  WARNING: No land within radius for {nation['name']} at ({cx},{cy})")
        elif result != (cx, cy):
            print(f"  Moved {nation['name']:30}: ({cx:4},{cy:4}) -> ({result[0]:4},{result[1]:4})")
            nation["coordinates"] = list(result)
        else:
            print(f"  OK    {nation['name']:30}: ({cx:4},{cy:4})")

    manifest["map"]["num_land_tiles"] = main_land
    manifest["mini_map"]["num_land_tiles"] = mini_land

    with open("resources/maps/onepieceworld/manifest.json", "w") as f:
        json.dump(manifest, f, indent=2)

    print("\n=== DONE ===")
    print(f"Main land: {main_land}, Mini land: {mini_land}")
    print(f"Calm belt rows for TerrainMapLoader: {calm_ranges}")
    print("\nNext: update src/core/game/TerrainMapLoader.ts calmBeltRows to match above.")


if __name__ == "__main__":
    main()
