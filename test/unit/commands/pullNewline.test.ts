import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import InMemoryBackend from "../../support/InMemoryBackend";
import runHush from "../../support/runHush";
import LineReader from "../../../src/utils/LineReader";

// hush pull ends the written .env with a newline (kernpunkt/hush#57).
// Values are made up.

let workDir: string;
const originalCwd = process.cwd();

beforeEach(() => {
    // pull reads and writes .env files and .hushrc.json in the cwd.
    workDir = mkdtempSync(path.join(tmpdir(), "hush-pull-newline-"));
    process.chdir(workDir);
});

afterEach(() => {
    process.chdir(originalCwd);
    rmSync(workDir, { recursive: true, force: true });
});

const seededBackend = () =>
    new InMemoryBackend().seed(
        "hush-app",
        JSON.stringify({
            message: "Pushed by a teammate",
            version: 2,
            updated_at: "2026-12-02T15:40:12",
            secrets: [
                { key: "API_KEY", value: "example" },
                { key: "MODE", value: "qa" },
            ],
        })
    );

describe("hush pull final newline", () => {
    it("writes the header, an empty line, one line per entry and exactly one final newline", async () => {
        const run = await runHush(["pull", "app", ".env"], seededBackend());

        expect(run.exitCode).toBe(0);
        const content = readFileSync(".env", "utf-8");
        expect(content).toBe('# Managed by Hush! as "hush-app"\n\nAPI_KEY="example"\nMODE="qa"\n');
        expect(content.endsWith("\n")).toBe(true);
        expect(content.endsWith("\n\n")).toBe(false);
    });

    it("keeps a line appended after the pull as an entry of its own", async () => {
        await runHush(["pull", "app", ".env"], seededBackend());

        appendFileSync(".env", "LOCAL=1\n");

        const entries = new LineReader().readLines(path.join(workDir, ".env"));
        expect(entries).toEqual([
            { key: "API_KEY", value: "example" },
            { key: "MODE", value: "qa" },
            { key: "LOCAL", value: "1" },
        ]);
    });

    it("pulls again without --force and without a diff warning", async () => {
        const backend = seededBackend();
        await runHush(["pull", "app", ".env"], backend);
        const first = readFileSync(".env", "utf-8");

        const run = await runHush(["pull", "app", ".env"], backend);

        expect(run.exitCode).toBe(0);
        expect(run.output).not.toContain("Warning");
        expect(run.output).toContain("Secrets successfully written to .env.");
        expect(readFileSync(".env", "utf-8")).toBe(first);
    });

    it("ends a file without entries with a single newline after the header", async () => {
        const backend = new InMemoryBackend().seed(
            "hush-app",
            JSON.stringify({ message: "Empty", version: 1, updated_at: "2026-12-02T15:40:12", secrets: [] })
        );

        const run = await runHush(["pull", "app", ".env"], backend);

        expect(run.exitCode).toBe(0);
        expect(readFileSync(".env", "utf-8")).toBe('# Managed by Hush! as "hush-app"\n');
    });
});
