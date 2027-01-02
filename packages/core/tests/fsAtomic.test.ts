import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const realRename = actual.renameSync;
  return { ...actual, __realRenameSync: realRename, renameSync: vi.fn(realRename) };
});

import { renameSync } from "node:fs";
// @ts-expect-error test-only escape hatch added by the vi.mock factory above
import { __realRenameSync } from "node:fs";
import {
  atomicWriteJsonSync,
  atomicWriteSync,
  exists,
  readJsonSync,
} from "../src/fsAtomic.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "baton-fsatomic-"));
  vi.mocked(renameSync).mockImplementation(
    __realRenameSync as unknown as typeof renameSync,
  );
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("atomicWriteSync", () => {
  it("writes exact content and creates missing parent directories", () => {
    const target = join(dir, "nested", "deep", "handoff.json");
    atomicWriteSync(target, '{"ok":true}\n');
    expect(readFileSync(target, "utf8")).toBe('{"ok":true}\n');
  });

  it("leaves no temp files behind after a successful write", () => {
    const target = join(dir, "handoff.json");
    atomicWriteSync(target, "content\n");
    const leftovers = readdirSync(dir).filter((f) => f.endsWith(".tmp"));
    expect(leftovers).toEqual([]);
  });

  it("replaces an existing destination completely (no stale tail)", () => {
    const target = join(dir, "handoff.json");
    atomicWriteSync(target, "x".repeat(500) + "\n");
    atomicWriteSync(target, "short\n");
    expect(readFileSync(target, "utf8")).toBe("short\n");
  });

  it("round-trips multi-byte unicode content", () => {
    const target = join(dir, "unicode.json");
    const payload = JSON.stringify({ note: "déjà vu — 手動 — 🚀", list: [1, 2, 3] });
    atomicWriteSync(target, payload);
    expect(readFileSync(target, "utf8")).toBe(payload);
  });

  it("re-throws and cleans up the temp file when rename fails (§21.5)", () => {
    const target = join(dir, "handoff.json");
    atomicWriteSync(target, "original\n");
    vi.mocked(renameSync).mockImplementation(() => {
      throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    });
    expect(() => atomicWriteSync(target, "replacement\n")).toThrow(/EACCES/);
    // Original destination untouched, temp file removed.
    expect(readFileSync(target, "utf8")).toBe("original\n");
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});

describe("atomicWriteJsonSync", () => {
  it("writes pretty-printed JSON with a trailing newline", () => {
    const target = join(dir, "data.json");
    atomicWriteJsonSync(target, { b: 1, a: [true, null] });
    expect(readFileSync(target, "utf8")).toBe('{\n  "b": 1,\n  "a": [\n    true,\n    null\n  ]\n}\n');
  });

  it("round-trips through readJsonSync", () => {
    const target = join(dir, "data.json");
    const value = { handoffs: [{ id: "abc", status: "draft" }], count: 1 };
    atomicWriteJsonSync(target, value);
    expect(readJsonSync(target)).toEqual(value);
  });
});

describe("readJsonSync / exists", () => {
  it("throws a SyntaxError on malformed JSON", () => {
    const target = join(dir, "broken.json");
    writeFileSync(target, "{ not json");
    expect(() => readJsonSync(target)).toThrow(SyntaxError);
  });

  it("reports existence accurately", () => {
    const target = join(dir, "present.txt");
    expect(exists(target)).toBe(false);
    mkdirSync(join(dir, "sub"), { recursive: true });
    writeFileSync(target, "hi");
    expect(exists(target)).toBe(true);
    expect(exists(join(dir, "sub"))).toBe(true);
  });
});