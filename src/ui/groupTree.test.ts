import { describe, expect, it } from "vitest";
import {
  buildGroupForest,
  EMPTY_GROUP,
  normalizeGroupPath,
  pathKeyToStoredGroup,
  pathSegments,
  sessionPathKey
} from "./groupTree";
import type { Session } from "./models";

describe("normalizeGroupPath", () => {
  it("joins segments with space-pipe-space", () => {
    expect(normalizeGroupPath("A|B")).toBe("A | B");
    expect(normalizeGroupPath("A | B")).toBe("A | B");
    expect(normalizeGroupPath(`A\\B/C`)).toBe("A | B | C");
  });

  it("empty → empty string", () => {
    expect(normalizeGroupPath("")).toBe("");
    expect(normalizeGroupPath("  |  |  ")).toBe("");
  });
});

describe("sessionPathKey", () => {
  it("canonical compact key for tree", () => {
    const s = {
      id: "1",
      name: "x",
      group: "PROXMOX | dev",
      authType: "password" as const,
      host: "h",
      port: 22,
      user: "u",
      jumpProxy: "",
      localForwards: ""
    };
    expect(sessionPathKey(s as Session)).toBe("PROXMOX|dev");
  });

  it("empty group → EMPTY_GROUP", () => {
    const s = {
      id: "1",
      name: "x",
      group: "",
      authType: "password" as const,
      host: "h",
      port: 22,
      user: "u",
      jumpProxy: "",
      localForwards: ""
    };
    expect(sessionPathKey(s as Session)).toBe(EMPTY_GROUP);
  });
});

describe("pathKeyToStoredGroup", () => {
  it("tree key to stored spaced form", () => {
    expect(pathKeyToStoredGroup("A|B")).toBe("A | B");
    expect(pathKeyToStoredGroup(EMPTY_GROUP)).toBe("");
  });
});

describe("buildGroupForest", () => {
  it("builds nested nodes", () => {
    const sessions: Session[] = [
      {
        id: "a",
        name: "n1",
        group: "Top | Sub",
        authType: "password",
        host: "h1",
        port: 22,
        user: "u",
        jumpProxy: "",
        localForwards: ""
      },
      {
        id: "b",
        name: "n2",
        group: "Top | Sub",
        authType: "password",
        host: "h2",
        port: 22,
        user: "u",
        jumpProxy: "",
        localForwards: ""
      }
    ];
    const forest = buildGroupForest(sessions, []);
    expect(forest.length).toBe(1);
    expect(forest[0].segment).toBe("Top");
    expect(forest[0].children.length).toBe(1);
    expect(forest[0].children[0].segment).toBe("Sub");
    expect(forest[0].children[0].sessions.length).toBe(2);
  });
});

describe("pathSegments", () => {
  it("splits spaced pipes", () => {
    expect(pathSegments("a | b")).toEqual(["a", "b"]);
    expect(pathSegments("a|b")).toEqual(["a", "b"]);
  });
});
