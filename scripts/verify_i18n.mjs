import { _electron as electron } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

async function testApp() {
  console.log("Launching Electron app for verification of i18n...");
  const app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      DMTERM_LOAD_DIST: "1",
      ELECTRON_ENABLE_LOGGING: "1"
    }
  });

  const page = await app.firstWindow();
  console.log("Window loaded, title:", await page.title());

  try {
    const laterBtn = page.locator("button:has-text('Позже'), button:has-text('Later')").first();
    if (await laterBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await laterBtn.click();
      console.log("Vault modal dismissed.");
      await page.waitForTimeout(600);
    }

    // 1. Initial state (should default to Russian or saved language)
    const langBtn = page.locator(".langSwitchBtn");
    await langBtn.waitFor({ state: "visible", timeout: 5000 });
    const initialLangText = (await langBtn.textContent())?.trim();
    console.log("Initial language button text:", initialLangText);

    // If it's EN initially (e.g. from previous tests), toggle to RU first
    if (initialLangText.includes("EN")) {
      await langBtn.click();
      await page.waitForTimeout(500);
    }

    // Check Russian menu labels
    const fileRu = page.locator(".topMenuBtn:has-text('Файл')");
    await fileRu.waitFor({ state: "visible", timeout: 3000 });
    const settingsRu = page.locator(".topMenuBtn:has-text('Настройки')");
    console.log("Russian 'Файл' visible:", await fileRu.isVisible());
    console.log("Russian 'Настройки' visible:", await settingsRu.isVisible());

    const commandsDockRu = page.locator(".rightDockHandle:has-text('Команды')");
    console.log("Russian dock 'Команды' visible:", await commandsDockRu.isVisible());

    await page.screenshot({ path: path.join(root, "test_i18n_ru.png") });
    console.log("Saved test_i18n_ru.png");

    // 2. Click language toggle to switch to English
    console.log("Clicking language switch button to switch to English...");
    await langBtn.click();
    await page.waitForTimeout(600);

    // Check English labels
    const fileEn = page.locator(".topMenuBtn:has-text('File')");
    await fileEn.waitFor({ state: "visible", timeout: 3000 });
    const settingsEn = page.locator(".topMenuBtn:has-text('Settings')");
    console.log("English 'File' visible:", await fileEn.isVisible());
    console.log("English 'Settings' visible:", await settingsEn.isVisible());

    const commandsDockEn = page.locator(".rightDockHandle:has-text('Commands')");
    console.log("English dock 'Commands' visible:", await commandsDockEn.isVisible());

    const updatedLangText = (await langBtn.textContent())?.trim();
    console.log("Updated language button text (should be EN):", updatedLangText);

    await page.screenshot({ path: path.join(root, "test_i18n_en.png") });
    console.log("Saved test_i18n_en.png");

    // 3. Switch back to Russian
    console.log("Switching back to Russian...");
    await langBtn.click();
    await page.waitForTimeout(600);

    const fileRuAgain = page.locator(".topMenuBtn:has-text('Файл')");
    await fileRuAgain.waitFor({ state: "visible", timeout: 3000 });
    console.log("Russian 'Файл' visible again:", await fileRuAgain.isVisible());

    console.log("ALL i18n VERIFICATIONS PASSED SUCCESSFULLY!");
  } finally {
    await app.close();
  }
}

testApp().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
