import fs from "node:fs";
import path from "node:path";

const releaseDir = path.resolve(process.cwd(), "release");

if (!fs.existsSync(releaseDir)) {
  process.exit(0);
}

// 1. Remove linux-unpacked directory (saves ~350MB+)
const unpackedDir = path.join(releaseDir, "linux-unpacked");
if (fs.existsSync(unpackedDir)) {
  console.log(`[cleanup] Removing intermediate directory: ${unpackedDir}`);
  fs.rmSync(unpackedDir, { recursive: true, force: true });
}

// 2. Keep only the latest 1 AppImage, remove older ones to save VM disk space
const files = fs.readdirSync(releaseDir)
  .filter((f) => f.startsWith("DMTerm-") && f.endsWith(".AppImage"))
  .map((f) => {
    const fullPath = path.join(releaseDir, f);
    const stats = fs.statSync(fullPath);
    return { name: f, path: fullPath, mtime: stats.mtimeMs };
  })
  .sort((a, b) => b.mtime - a.mtime);

if (files.length > 1) {
  // Keep files[0] (latest), remove the rest
  for (let i = 1; i < files.length; i++) {
    console.log(`[cleanup] Removing previous release to save disk: ${files[i].name}`);
    fs.unlinkSync(files[i].path);
  }
}

console.log("[cleanup] Release directory cleaned up successfully.");
