const fs = require("fs");
const { buildGroupForest } = require("./ts-out-tree.js");
const data = JSON.parse(fs.readFileSync("dmterm-export-2026-04-08.json"));
console.log("Building forest...");
const forest = buildGroupForest(data.sessions, data.groups);
console.log("Done!", forest.length);
