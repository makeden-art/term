export interface ParsedCsvSession {
  name: string;
  host: string;
  port: number;
  user: string;
  connectionType?: string;
  kind?: string;
}

export function parseSessionsFromCsv(csvText: string): ParsedCsvSession[] {
  if (!csvText || !csvText.trim()) return [];

  const rawLines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (rawLines.length === 0) return [];

  // Detect delimiter from first non-empty line
  const firstLine = rawLines[0];
  let delimiter = ";";
  if (!firstLine.includes(";") && firstLine.includes(",")) {
    delimiter = ",";
  } else if (!firstLine.includes(";") && !firstLine.includes(",") && firstLine.includes("\t")) {
    delimiter = "\t";
  }

  // Helper to split line with quotes support
  const splitLine = (line: string): string[] => {
    const result: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        result.push(cur.trim().replace(/^"|"$/g, ""));
        cur = "";
      } else {
        cur += ch;
      }
    }
    result.push(cur.trim().replace(/^"|"$/g, ""));
    return result;
  };

  const headerCells = splitLine(firstLine).map((h) => h.toLowerCase());
  const nameIdx = headerCells.findIndex((h) => h === "name" || h === "имя" || h === "название" || h === "session");
  const hostIdx = headerCells.findIndex((h) => h === "host" || h === "хост" || h === "ip" || h === "адрес" || h === "hostname");
  const connTypeIdx = headerCells.findIndex((h) => h === "connectiontype" || h === "type" || h === "тип" || h === "proto" || h === "protocol");
  const portIdx = headerCells.findIndex((h) => h === "port" || h === "порт");
  const userIdx = headerCells.findIndex((h) => h === "user" || h === "пользователь" || h === "username" || h === "login");

  const hasHeader = nameIdx !== -1 || hostIdx !== -1;
  const startIdx = hasHeader ? 1 : 0;
  const sessions: ParsedCsvSession[] = [];

  for (let i = startIdx; i < rawLines.length; i++) {
    const cells = splitLine(rawLines[i]);
    if (cells.length === 0 || cells.every((c) => !c)) continue;

    let name = "";
    let host = "";
    let port = 22;
    let user = "";
    let connectionType = "SSHShell";

    if (hasHeader) {
      if (nameIdx !== -1 && cells[nameIdx]) name = cells[nameIdx];
      if (hostIdx !== -1 && cells[hostIdx]) host = cells[hostIdx];
      if (connTypeIdx !== -1 && cells[connTypeIdx]) connectionType = cells[connTypeIdx];
      if (portIdx !== -1 && cells[portIdx]) {
        const p = parseInt(cells[portIdx], 10);
        if (!isNaN(p) && p > 0) port = p;
      }
      if (userIdx !== -1 && cells[userIdx]) user = cells[userIdx];
    } else {
      // Fallback: column 0 = Name/Host, column 1 = Host/IP, column 2 = ConnectionType
      if (cells.length >= 2) {
        name = cells[0];
        host = cells[1];
        if (cells[2]) connectionType = cells[2];
      } else {
        name = cells[0];
        host = cells[0];
      }
    }

    if (!host && name) host = name;
    if (!name && host) name = host;
    if (!host) continue;

    const isVnc = connectionType.toLowerCase().includes("vnc");
    if (isVnc && port === 22) {
      port = 5900;
    }

    sessions.push({
      name,
      host,
      port,
      user,
      connectionType,
      kind: isVnc ? "vnc" : "ssh"
    });
  }

  return sessions;
}
