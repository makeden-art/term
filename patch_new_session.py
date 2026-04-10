import re

with open('src/ui/App.tsx', 'r') as f:
    text = f.read()

# Locate the showNewSession block
replacement = """
          {showNewSession ? (
            <div className="row">
              {sessions.some(s => s.isTemplate) && (
              <div className="field">
                <label>По шаблону (опционально)</label>
                <select onChange={(e) => {
                  if (!e.target.value) return;
                  const tmpl = sessions.find(s => s.id === e.target.value);
                  if (tmpl) {
                    setDraft(d => ({ ...d, ...tmpl, id: undefined, name: d.name || "", isTemplate: false }));
                  }
                }}>
                  <option value="">-- Выбрать шаблон --</option>
                  {sessions.filter(s => s.isTemplate).map(tmpl => (
                    <option key={tmpl.id} value={tmpl.id}>{tmpl.name}</option>
                  ))}
                </select>
              </div>
              )}
              <div className="field">
"""

text = re.sub(r'          \{showNewSession \? \(\n            <div className="row">\n              <div className="field">', replacement, text)

with open('src/ui/App.tsx', 'w') as f:
    f.write(text)

