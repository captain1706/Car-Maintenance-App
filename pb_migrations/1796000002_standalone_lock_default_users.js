/// <reference path="../pb_data/types.d.ts" />

// STANDALONE ONLY: a fresh PocketBase ships a default "users" collection that
// anyone can sign up to. Car Tracker uses "car_users" instead, so turn off
// sign-up on the default one. Drop this file if you merge into another app.

migrate((app) => {
  let users;
  try {
    users = app.findCollectionByNameOrId("users");
  } catch (_) {
    return; // not there, nothing to do
  }
  users.createRule = null;
  app.save(users);
}, (app) => {
  try {
    const users = app.findCollectionByNameOrId("users");
    users.createRule = "";
    app.save(users);
  } catch (_) {}
});
