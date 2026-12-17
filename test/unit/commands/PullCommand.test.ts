import { describe, it, expect, vi, beforeEach } from 'vitest'
import PullCommand from "../../../src/commands/PullCommand";
import MockLineReader from "../../support/MockLineReader";
import { EnvDiffResult, isEnvDiffResult } from "../../../src/utils/envDiff";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { mockClient } from 'aws-sdk-client-mock';

// Mock the fs module
vi.mock("fs", () => ({
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  existsSync: vi.fn(),
}));

// Get mocked fs functions
import { readFileSync, writeFileSync, existsSync } from "fs";
const readFileSyncMock = readFileSync as any;
const writeFileSyncMock = writeFileSync as any;
const existsSyncMock = existsSync as any;

// Mock AWS SDK
const secretsManagerMock = mockClient(SecretsManagerClient);

describe("PullCommand", () => {
    beforeEach(() => {
        secretsManagerMock.reset();
        vi.clearAllMocks();
    });
    it("adds a note to the file, informing you that the file is managed by Hush!", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test", force: true});
        command.setLineReader(new MockLineReader([
            { key: "HELLO", value: "WORLD"},
            { key: "RAX", value: "KNAX" }
        ]));
        
        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify(
                [
                    { key: "HELLO", value: "MUNDO"},
                    { key: "RAX", value: "KNAX" }
                ]
            )
        });
        const result = await command.execute();
        expect(writeFileSyncMock).toHaveBeenCalled();
        const calls = writeFileSyncMock.mock.calls;
        expect(calls.length).toBeGreaterThan(0);
        const content = calls[0][1];
        expect((content as string).startsWith("# Managed by Hush!"));
    });
    it("pulls secrets pushed before 2.1.0 (payload without version)", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test", force: true});
        command.setLineReader(new MockLineReader([]));

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify({
                message: "Pushed with Hush 2.0.4",
                updated_at: new Date().toISOString(),
                secrets: [{ key: "HELLO", value: "MUNDO" }],
            })
        });

        await command.execute();

        const envWrite = writeFileSyncMock.mock.calls.find((call: any[]) => String(call[0]).endsWith(".env.test"));
        expect(envWrite).toBeDefined();
        expect(envWrite[1]).toContain('HELLO="MUNDO"');
        const versionsWrite = writeFileSyncMock.mock.calls.find((call: any[]) => String(call[0]).endsWith(".hushrc.json"));
        expect(Object.values(JSON.parse(versionsWrite[1]))).toEqual([{ version: 0 }]);
    });
    it("makes you aware of changes before writing to file", async() => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test"});
        command.setLineReader(new MockLineReader([
            { key: "HELLO", value: "WORLD"},
            { key: "RAX", value: "KNAX" }
        ]));

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify(
                [
                    {key: "HELLO", value: "MUNDO"},
                    {key: "HUDE", value: "FUDE"},
                ]
            )
        })

        const result = await command.execute() as EnvDiffResult;

        expect(secretsManagerMock.commandCalls(GetSecretValueCommand)).toHaveLength(1);
        expect(writeFileSyncMock).not.toHaveBeenCalled();
        expect(isEnvDiffResult(result)).toBeTruthy();
        expect(result.added).toContain('HUDE="FUDE"');
        expect(result.removed).toContain('RAX="KNAX"');
        expect(result.changed).toContain('HELLO="MUNDO"');
    });
    it("can be forced to write changes with the force option", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test", force: true});
        command.setLineReader(new MockLineReader(['HELLO="WORLD"','RAX="KNAX"']));

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify(
                [
                    {key: "HELLO", value: "MUNDO"},
                    {key: "HUDE", value: "FUDE"},
                ]
            )
        });

        const result = await command.execute();

        expect(secretsManagerMock.commandCalls(GetSecretValueCommand)).toHaveLength(1);
        expect(writeFileSyncMock).toHaveBeenCalled();
        expect(result).toContain("successfully written");
        expect(result).toContain(".env.test");
    });
    it("prints the time of the update on the 24-hour clock", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test", force: true});
        command.setLineReader(new MockLineReader([]));

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify({
                message: "Pushed by a teammate",
                version: 3,
                updated_at: "2026-12-02T15:40:12",
                secrets: [{ key: "API_KEY", value: "example" }],
            })
        });

        const result = await command.execute();

        expect(result).toContain("Updated at: 2026-12-02 15:40:12");
    });
    it("will write without force if secret file is empty", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test"});
        command.setLineReader(new MockLineReader([]));

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify(
                [
                    {key: "HELLO", value: "MUNDO"},
                    {key: "HUDE", value: "FUDE"},
                ]
            )
        });

        const result = await command.execute();

        expect(secretsManagerMock.commandCalls(GetSecretValueCommand)).toHaveLength(1);
        expect(writeFileSyncMock).toHaveBeenCalled();
        expect(result).toContain("successfully written");
        expect(result).toContain(".env.test");
    });

    it("wraps secret values containing double quotes in single quotes", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test", force: true});
        command.setLineReader(new MockLineReader([]));

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify(
                [
                    { key: "TAX_CATEGORY_MAPPING", value: '{"ST19":"<ID1>","ST07":"<ID2>"}'},
                ]
            )
        });

        await command.execute();

        expect(writeFileSyncMock).toHaveBeenCalled();
        const content = writeFileSyncMock.mock.calls[0][1] as string;
        expect(content).toContain(
            'TAX_CATEGORY_MAPPING=\'{"ST19":"<ID1>","ST07":"<ID2>"}\''
        );
    });

    it("handles error when reading current env file", async () => {
        const command = new PullCommand({ key: "secret-name", envFile: "./.env.test"});
        
        // Mock LineReader to throw an error
        const mockLineReader = {
            readLines: vi.fn().mockImplementation(() => {
                throw new Error("File read error");
            })
        };
        command.setLineReader(mockLineReader as any);

        secretsManagerMock.on(GetSecretValueCommand).resolves({
            $metadata: {},
            SecretString: JSON.stringify([
                { key: "HELLO", value: "WORLD" }
            ])
        });

        const result = await command.execute();

        expect(secretsManagerMock.commandCalls(GetSecretValueCommand)).toHaveLength(1);
        expect(writeFileSyncMock).toHaveBeenCalled();
        expect(result).toContain("successfully written");
    });

    it("aborts and throws when .hushrc.json is corrupted", async () => {
        const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            const command = new PullCommand({ key: "secret-name", envFile: "./.env.test"});
            command.setLineReader(new MockLineReader([]));

            existsSyncMock.mockReturnValue(true);
            readFileSyncMock.mockReturnValue("invalid json content");

            secretsManagerMock.on(GetSecretValueCommand).resolves({
                $metadata: {},
                SecretString: JSON.stringify([
                    { key: "HELLO", value: "WORLD" }
                ])
            });

            await expect(command.execute()).rejects.toThrow(
                ".hushrc.json is corrupted or invalid. Fix or remove the file and retry."
            );
            // Env file was written, but .hushrc.json update was aborted
            expect(writeFileSyncMock).toHaveBeenCalledTimes(1);
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });
    describe("with a secret that has no text value (kernpunkt/hush#41)", () => {
        const expectedError = "Secret hush-secret-name has no text value (SecretString) and can't be read by Hush.";
        const cases: [string, any, boolean][] = [
            ["no SecretString", { $metadata: {}, SecretString: undefined }, false],
            ["a binary secret", { $metadata: {}, SecretBinary: new Uint8Array([1, 2, 3]) }, false],
            ["an empty SecretString", { $metadata: {}, SecretString: "" }, false],
            ["no SecretString and --force", { $metadata: {}, SecretString: undefined }, true],
            ["an empty SecretString and --force", { $metadata: {}, SecretString: "" }, true],
        ];

        for (const [name, response, force] of cases) {
            it(`throws and writes neither .env nor .hushrc.json with ${name}`, async () => {
                const command = new PullCommand({ key: "secret-name", envFile: "./.env.test", force });
                command.setLineReader(new MockLineReader([
                    { key: "HELLO", value: "WORLD" },
                ]));
                secretsManagerMock.on(GetSecretValueCommand).resolves(response);

                await expect(command.execute()).rejects.toThrow(expectedError);
                expect(writeFileSyncMock).not.toHaveBeenCalled();
            });
        }

        it("throws and writes nothing when the local .env is empty", async () => {
            const command = new PullCommand({ key: "secret-name", envFile: "./.env.test" });
            command.setLineReader(new MockLineReader([]));
            secretsManagerMock.on(GetSecretValueCommand).resolves({ $metadata: {}, SecretString: undefined });

            await expect(command.execute()).rejects.toThrow(expectedError);
            expect(writeFileSyncMock).not.toHaveBeenCalled();
        });
    });
});