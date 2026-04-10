const fs = require('fs');

let css = fs.readFileSync('src/ui/styles.css', 'utf-8');
css = css.replace(
  `.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  flex: 1;
}`,
  `.main {
  display: grid;
  grid-template-rows: auto 1fr auto;
  min-width: 0;
  min-height: 0;
}`
);

fs.writeFileSync('src/ui/styles.css', css);
console.log("Reverted styles.css");
