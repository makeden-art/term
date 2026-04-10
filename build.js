const builder = require("electron-builder");
const Platform = builder.Platform;

builder.build({
  targets: Platform.LINUX.createTarget(["AppImage"]),
  config: {
    publish: ["never"]
  }
}).then(() => {
  console.log("Build complete");
}).catch((error) => {
  console.error("Build failed", error);
  process.exit(1);
});
