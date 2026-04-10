with open('src/ui/styles.css', 'r') as f:
    text = f.read()

text = text.replace(""".rightDockHandles {
  display: flex;
  flex-direction: column;
  justify-content: center;
  width: 40px;
  height: 100%;
  background: linear-gradient(180deg, var(--panel), var(--panel2));
  border-left: 1px solid var(--border);
  border-radius: 8px 0 0 8px;
  overflow: hidden;
  z-index: 10;
}""", """.rightDockHandles {
  display: flex;
  flex-direction: column;
  justify-content: center;
  width: 40px;
  height: 100%;
  background: linear-gradient(180deg, var(--panel), var(--panel2));
  border-left: 1px solid var(--border);
  border-radius: 8px 0 0 8px;
  overflow: hidden;
  z-index: 10;
  grid-column: 3;
  grid-row: 1;
}""")

with open('src/ui/styles.css', 'w') as f:
    f.write(text)

