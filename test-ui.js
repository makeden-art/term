const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.connectOverCDP('http://localhost:9222');
  const defaultContext = browser.contexts()[0];
  const page = defaultContext.pages()[0];
  page.on('console', msg => console.log('BROWSER CONSOLE:', msg.text()));
  console.log('Connected!');
  
  await page.waitForSelector('text=Импорт');
  console.log('Found Импорт button. Enabling upload interception...');
  
  // We can't easily intercept the native electron dialog.showOpenDialog.
  // Instead, we will evaluate JS in the browser context to simulate the IPC response!
  await page.evaluate(() => {
    // Override window.api.transferImport temporarily
    const old = window.api.transferImport;
    window.api.transferImport = async () => {
      console.log('Mocked transferImport called!');
      return await window.api.invoke('transfer:import:mock');
    };
  });
  console.log('Mock setup done.');
})();
