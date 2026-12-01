/// <reference path="../pb_data/types.d.ts" />

// Shared tools and equipment (floor jack, jack stands, torque wrench...).
// Bought once, usable on several cars and in many service entries.
//  - "cars" empty means "all cars, including ones added later".
//  - Log entries list the tools they used in "tools"; that never adds cost.
//  - Soft-deleted ("deleted") and last-write-wins on "client_updated",
//    like log entries.

const AUTH_RULE = '@request.auth.collectionName = "car_users"';

migrate((app) => {
  const cars = app.findCollectionByNameOrId("car_cars");

  const tools = new Collection({
    type: "base",
    name: "car_tools",
    listRule: AUTH_RULE,
    viewRule: AUTH_RULE,
    createRule: AUTH_RULE,
    updateRule: AUTH_RULE,
    deleteRule: AUTH_RULE,
    fields: [
      { name: "name", type: "text", required: true, max: 200 },
      { name: "cost", type: "number", min: 0 },
      { name: "date", type: "text", max: 10, pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      { name: "cars", type: "relation", collectionId: cars.id, maxSelect: 50, cascadeDelete: false },
      { name: "notes", type: "text", max: 5000 },
      { name: "deleted", type: "bool" },
      { name: "client_updated", type: "number", min: 0 },
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
  });
  app.save(tools);

  const entries = app.findCollectionByNameOrId("car_log_entries");
  entries.fields.add(new Field({
    name: "tools",
    type: "relation",
    collectionId: tools.id,
    maxSelect: 200,
    cascadeDelete: false,
  }));
  app.save(entries);
}, (app) => {
  const entries = app.findCollectionByNameOrId("car_log_entries");
  entries.fields.removeByName("tools");
  app.save(entries);
  app.delete(app.findCollectionByNameOrId("car_tools"));
});
