/// <reference path="../../../../packages/plugin-sdk/index.d.ts" />
// @ts-check
apg.registerCommand("insert", () => {
  const template = /** @type {{ shapes: import("../../../../packages/plugin-sdk").ShapeRequest[] }} */ (/** @type {unknown} */ (apg.readResource()));
  if (!template || !Array.isArray(template.shapes) || template.shapes.length === 0) throw new Error("Invalid card template");
  apg.mutate(template.shapes);
  apg.preview("Card inserted");
});

apg.registerCommand("component", () => {
  const template = /** @type {{ shapes: import("../../../../packages/plugin-sdk").ShapeRequest[] }} */ (/** @type {unknown} */ (apg.readResource()));
  apg.mutate({ kind: "component.create", componentType: "card", schemaVersion: 1, data: { title: "Card" }, fallback: template.shapes.map(shape => ({ ...shape, start: {x:shape.start.x-0.2,y:shape.start.y+0.35}, end: {x:shape.end.x-0.2,y:shape.end.y+0.35} })) });
  apg.preview("Semantic card inserted");
});
apg.registerCommand("upgrade", () => {
  const item = apg.readScene()?.items.find(item => item.component?.pluginId === "aevia.shape-template");
  if (!item?.component) throw new Error("Insert a semantic card first");
  const template = /** @type {{ shapes: import("../../../../packages/plugin-sdk").ShapeRequest[] }} */ (/** @type {unknown} */ (apg.readResource()));
  const fallback = template.shapes.map(shape => ({ ...shape, color: "#16a34a", fillColor: "#16a34a", start: {x:shape.start.x-0.2,y:shape.start.y+0.35}, end: {x:shape.end.x-0.2,y:shape.end.y+0.35} }));
  apg.mutate({ kind: "component.replace", elementId: item.elementId, componentType: "card", schemaVersion: 2, data: { title: "Card v2" }, fallback });
  apg.preview("Semantic card upgraded");
});
apg.registerCommand("image", () => {
  apg.mutate(/** @type {import("../../../../packages/plugin-sdk").ImageRequest} */ (/** @type {unknown} */ (apg.readResource())));
  apg.preview("Image inserted");
});
