const fs = require('fs');
let code = fs.readFileSync('src/ui/SessionSettings.tsx', 'utf8');

// 1. Target Identity Select
const t1_from = `<div className="fieldLabelRow tight">
                <span>Identity file (-i)</span>
                <button type="button" className="btn secondary" onClick={() => void chooseIdentity("target")}>Обзор…</button>
              </div>
              <select`;

const t1_to = `<div className="fieldLabelRow tight">
                <span>Identity file (-i)</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn secondary" style={{ padding: "4px 8px" }} onClick={() => void chooseIdentity("target")}>Обзор…</button>
                <select`;

code = code.replace(t1_from, t1_to);

// Add closing </div> for the target select flex container
// Look for `</select>\n            </div>\n          )}` AFTER t1_to inside Target Auth
code = code.replace(
  `                {identityOptions.map((f) => (
                  <option key={f.path} value={f.path}>{f.name}</option>
                ))}
              </select>
            </div>
          )}`,
  `                {identityOptions.map((f) => (
                  <option key={f.path} value={f.path}>{f.name}</option>
                ))}
              </select>
              </div>
            </div>
          )}`
);

// 2. Jump Identity Select
const t2_from = `<div className="fieldLabelRow tight">
                    <span>Ключ</span>
                    <button type="button" className="btn secondary" onClick={() => chooseIdentity(\`jump_\${i}\`)}>Обзор…</button>
                  </div>
                  <select`;

const t2_to = `<div className="fieldLabelRow tight">
                    <span>Ключ</span>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="btn secondary" style={{ padding: "4px 8px" }} onClick={() => chooseIdentity(\`jump_\${i}\`)}>Обзор…</button>
                    <select`;

code = code.replace(t2_from, t2_to);

// Add closing </div> for the jump select flex container
code = code.replace(
  `                    {identityOptions.map(f => (<option key={f.path} value={f.path}>{f.name}</option>))}
                  </select>
                </div>
              )}`,
  `                    {identityOptions.map(f => (<option key={f.path} value={f.path}>{f.name}</option>))}
                  </select>
                  </div>
                </div>
              )}`
);

fs.writeFileSync('src/ui/SessionSettings.tsx', code);
console.log("Patched Obzor layout");
