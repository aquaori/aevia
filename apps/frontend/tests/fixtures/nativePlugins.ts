import brushes from "../../../../plugins/official/native-brushes/manifest.json";
import shapes from "../../../../plugins/official/native-shapes/manifest.json";
import text from "../../../../plugins/official/native-text/manifest.json";
import stickers from "../../../../plugins/official/native-stickers/manifest.json";
import eraser from "../../../../plugins/official/native-eraser/manifest.json";
import palette from "../../../../plugins/official/native-palette/manifest.json";
import { parseApgCatalog } from "../../src/service/apgCatalog";

export const nativeCatalog = parseApgCatalog({ version: 1, plugins: [brushes, shapes, text, stickers, eraser, palette].map(manifest => ({ manifest, enabled: true })) })!;
