import { GameMap, GameMapImpl } from "./GameMap";
import { GameMapLoader } from "./GameMapLoader";
import { GameMapType } from "./Game";
import { z } from "zod";

const WRAPPING_MAPS = new Set<GameMapType>([
  GameMapType.World,
  GameMapType.GiantWorldMap,
]);

export type TerrainMapData = {
  manifest: MapManifest;
  gameMap: GameMap;
  miniGameMap: GameMap;
};

const loadedMaps = new Map<GameMapType, TerrainMapData>();

export const MapMetadataSchema = z.object({
  height: z.number(),
  num_land_tiles: z.number(),
  width: z.number(),
});
export type MapMetadata = z.infer<typeof MapMetadataSchema>;

export const NationSchema = z.object({
  coordinates: z.tuple([z.number(), z.number()]),
  flag: z.string().optional().default(""),
  name: z.string(),
  strength: z.number(),
});
export type Nation = z.infer<typeof NationSchema>;

export const MapManifestSchema = z.object({
  map: MapMetadataSchema,
  mini_map: MapMetadataSchema,
  name: z.string(),
  nations: NationSchema.array(),
});
export type MapManifest = z.infer<typeof MapManifestSchema>;

export async function loadTerrainMap(
  map: GameMapType,
  terrainMapFileLoader: GameMapLoader,
): Promise<TerrainMapData> {
  const cached = loadedMaps.get(map);
  if (cached !== undefined) return cached;
  const mapFiles = terrainMapFileLoader.getMapData(map);
  const wraps = WRAPPING_MAPS.has(map);

  const manifest = await mapFiles.manifest();
  const isOnePiece = map === GameMapType.OnePieceWorld;
  const calmBeltRows = isOnePiece
    ? [
      { min: 973, max: 1014 },
      { min: 1232, max: 1270 },
    ]
    : [];
  const gameMap = await genTerrainFromBin(
    manifest.map,
    await mapFiles.mapBin(),
    wraps,
    calmBeltRows,
  );
  const miniGameMap = await genTerrainFromBin(
    manifest.mini_map,
    await mapFiles.miniMapBin(),
    wraps,
    calmBeltRows,
  );
  const result = {
    gameMap,
    manifest: await mapFiles.manifest(),
    miniGameMap,
  };
  loadedMaps.set(map, result);
  return result;
}

export async function genTerrainFromBin(
  mapData: MapMetadata,
  data: Uint8Array,
  wrapsHorizontally = false,
  calmBeltLandRows: Array<{ min: number; max: number }> = [],
): Promise<GameMap> {
  if (data.length !== mapData.width * mapData.height) {
    throw new Error(
      `Invalid data: buffer size ${data.length} incorrect for ${mapData.width}x${mapData.height
      } terrain plus 4 bytes for dimensions.`,
    );
  }

  return new GameMapImpl(
    mapData.width,
    mapData.height,
    data,
    mapData.num_land_tiles,
    wrapsHorizontally,
    calmBeltLandRows,
  );
}
