import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import envDiff from "../../../src/utils/envDiff";

describe("envDiff", () => {
  it("notices additions", () => {
    const newEnv = [
      { key: "API_URL", value: "https://www.kernpunkt.de" },
      { key: "USERNAME", value: "joern" }
    ];
      
    const oldEnv = [{ key: "USERNAME", value: "joern"}];
    const { added } = envDiff(oldEnv, newEnv);

    expect(added).toContain('API_URL="https://www.kernpunkt.de"');
  });
  it("notices deletions", () => {
    const newEnv = [{ key: "USERNAME", value: "joern"}];
    const oldEnv = [
      { key: "USERNAME", value: "joern"},
      { key: "MOOD", value: "elevated"}
    ];

    const { removed } = envDiff(oldEnv, newEnv);

    expect(removed).toContain('MOOD="elevated"');
  });
  it("notices changes", () => {
    const newEnv = [{ key: "MOOD", value: "elevated"}];
    const oldEnv = [{ key: "MOOD", value: "depressed"}];
    const { added, removed, changed } = envDiff(oldEnv, newEnv);

    expect(changed).toContain('MOOD="elevated"');
    expect(added.length).toBe(0);
    expect(removed.length).toBe(0);
  });
});

describe("envDiff lists only the keys that differ (kernpunkt/hush#56)", () => {
  const entries = (env: Record<string, string>) =>
    Object.entries(env).map(([key, value]) => ({ key, value }));

  it("lists only the key whose value differs as changed", () => {
    const result = envDiff(entries({ A: "1", B: "2" }), entries({ A: "1", B: "3" }));

    expect(result).toEqual({ changed: ['B="3"'], added: [], removed: [] });
  });
  it("lists added and removed keys without any changed key", () => {
    const result = envDiff(
      entries({ A: "1", B: "2", LOCAL: "1" }),
      entries({ A: "1", B: "2", NEW: "on" })
    );

    expect(result).toEqual({ changed: [], added: ['NEW="on"'], removed: ['LOCAL="1"'] });
  });
  it("lists added, removed and changed keys together", () => {
    const result = envDiff(
      entries({ A: "1", B: "2", LOCAL: "1" }),
      entries({ A: "1", B: "3", NEW: "on" })
    );

    expect(result).toEqual({ changed: ['B="3"'], added: ['NEW="on"'], removed: ['LOCAL="1"'] });
  });
  it("keeps the whole value of a changed key that contains =", () => {
    const result = envDiff(entries({ URL: "a" }), entries({ URL: "a=b" }));

    expect(result).toEqual({ changed: ['URL="a=b"'], added: [], removed: [] });
  });
  it("returns empty lists when both sides are equal", () => {
    const result = envDiff(entries({ A: "1", B: "2" }), entries({ A: "1", B: "2" }));

    expect(result).toEqual({ changed: [], added: [], removed: [] });
  });
});
