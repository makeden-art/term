import { describe, it, expect } from "vitest";
import { formatSpeed, formatEta } from "./SftpPanel";

describe("SFTP transfer formatting", () => {
  it("formats speed correctly across B/s, KB/s, MB/s", () => {
    expect(formatSpeed(500)).toBe("500 B/s");
    expect(formatSpeed(1024 * 50)).toBe("50.0 KB/s");
    expect(formatSpeed(1024 * 1024 * 3.5)).toBe("3.5 MB/s");
  });

  it("formats ETA correctly in Russian and English", () => {
    expect(formatEta(0, "ru")).toBe("0s");
    expect(formatEta(45, "ru")).toBe("45 сек");
    expect(formatEta(45, "en")).toBe("45s");
    expect(formatEta(90, "ru")).toBe("1 мин 30 сек");
    expect(formatEta(90, "en")).toBe("1m 30s");
  });
});
