const fs = require('fs');
let code = fs.readFileSync('src/ui/SessionSettings.tsx', 'utf8');

// 1. Primary Target Auth Row
// From: <div className="row cols2"> (at line 116)
// To: <div className="sshAuthKeyGrid">
code = code.replace(
  '<div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Primary Target Auth</div>\n        <div className="row cols2">',
  '<div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>Primary Target Auth</div>\n        <div className="sshAuthKeyGrid">'
);

// 2. Primary Target Auth labels
code = code.replace('<label>Method</label>', '<div className="fieldLabelRow tight"><span>Method</span></div>');
code = code.replace('<label>Target Password</label>', '<div className="fieldLabelRow tight"><span>Target Password</span></div>');


// 3. Jump Auth Row
// From: <div className="row cols2" style={{ marginTop: 8 }}>
// To: <div className="sshAuthKeyGrid" style={{ marginTop: 8 }}>
// There are multiple "row cols2", we want the one inside the jump loop:
// We'll replace it specifically.
code = code.replace(
  '<div className="row cols2" style={{ marginTop: 8 }}>\n              <div className="field">\n                <label>Авторизация</label>',
  '<div className="sshAuthKeyGrid" style={{ marginTop: 8 }}>\n              <div className="field">\n                <div className="fieldLabelRow tight"><span>Авторизация</span></div>'
);

code = code.replace(
  '              {authMode === "password" ? (\n                <div className="field">\n                  <label>Пароль</label>',
  '              {authMode === "password" ? (\n                <div className="field">\n                  <div className="fieldLabelRow tight"><span>Пароль</span></div>'
);

fs.writeFileSync('src/ui/SessionSettings.tsx', code);
console.log("Patched Labels");
