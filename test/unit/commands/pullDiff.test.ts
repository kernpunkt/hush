import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import InMemoryBackend from "../../support/InMemoryBackend";
import runHush from "../../support/runHush";

// The diff warning of hush pull (kernpunkt/hush#56). Values are made up.

let workDir: string;
const originalCwd = process.cwd();

beforeEach(() => {
    // pull reads and writes .env files and .hushrc.json in the cwd.
    workDir = mkdtempSync(path.join(tmpdir(), "hush-pull-diff-"));
    process.chdir(workDir);
});

afterEach(() => {
    process.chdir(originalCwd);
    rmSync(workDir, { recursive: true, force: true });
});

const stored = (secrets: { key: string; value: string }[]) =>
    JSON.stringify({
        message: "Pushed by a teammate",
        version: 2,
        updated_at: "2026-12-02T15:40:12",
        secrets,
    });

describe("hush pull diff warning", () => {
    it("prints only the key whose value differs", async () => {
        writeFileSync(".env", 'A="1"\nB="2"\n');
        const backend = new InMemoryBackend().seed(
            "hush-app",
            stored([{ key: "A", value: "1" }, { key: "B", value: "3" }])
        );

        const run = await runHush(["pull", "app", ".env"], backend);

        expect(run.exitCode).toBe(1);
        const diffLines = run.output.split("\n").filter((line) => /\[(ADD   |REMOVE|CHANGE)\]/.test(line));
        expect(diffLines).toEqual(['\t[CHANGE] B="3"']);
        expect(run.output).not.toMatch(/\bA="1"/);
        expect(readFileSync(".env", "utf-8")).toBe('A="1"\nB="2"\n');
    });

    it("writes the file without a warning when both sides are equal", async () => {
        writeFileSync(".env", 'A="1"\nB="2"\n');
        const backend = new InMemoryBackend().seed(
            "hush-app",
            stored([{ key: "A", value: "1" }, { key: "B", value: "2" }])
        );

        const run = await runHush(["pull", "app", ".env"], backend);

        expect(run.exitCode).toBe(0);
        expect(run.output).not.toContain("Warning");
        expect(run.output).toContain("Secrets successfully written to .env.");
        expect(readFileSync(".env", "utf-8")).toContain("# Managed by Hush!");
    });
});
