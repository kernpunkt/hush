import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import AzureBackend, { MAX_VALUE_BYTES } from "../../../src/backends/azure/AzureBackend";
import { BackendError } from "../../../src/backends/BackendError";
import { stripAnsi } from "../../../src/utils/ChalkTable";
import DateFormatter from "../../../src/utils/DateFormatter";
import ListCommand from "../../../src/commands/ListCommand";
import {
    credentialError,
    fakeKeyVault,
    firewallError,
    keyVaultError,
    otherTenantError,
    publicAccessDisabledError,
    refusedSignInError,
    restError,
    secretDisabledError,
} from "../../support/fakeKeyVault";

vi.mock("@azure/keyvault-secrets", () => import("../../support/fakeKeyVault").then((m) => m.keyVaultSecretsModule));
vi.mock("@azure/identity", () => import("../../support/fakeKeyVault").then((m) => m.identityModule));

// F-04: the Azure Key Vault backend against a fake SecretClient. All values
// are made up.

const VAULT_URL = "https://example-vault-1.vault.azure.net";
const TENANT = "00000000-1111-2222-3333-444444444444";
const DAY = 24 * 60 * 60 * 1000;

const backend = (tenantId?: string) => new AzureBackend({ vaultUrl: VAULT_URL, tenantId });

/** The SDK methods called so far, in order. */
const methods = () => fakeKeyVault.calls.map(({ method }) => method);

/** The BackendError the call fails with, its message without ANSI codes. */
const failure = async (promise: Promise<unknown> | (() => unknown)) => {
    try {
        await (typeof promise === "function" ? promise() : promise);
    } catch (error) {
        expect(error).toBeInstanceOf(BackendError);
        const { kind, message } = error as BackendError;
        return { kind, message: stripAnsi(message) };
    }
    throw new Error("expected the backend call to fail");
};

beforeEach(() => {
    fakeKeyVault.reset();
});

describe("setup", () => {
    it("has the names and the location of the vault, lowercase, without calling Azure", () => {
        const azure = new AzureBackend({ vaultUrl: "https://Example-Vault-1.vault.azure.net/" });

        expect(azure.displayName).toBe("Azure Key Vault");
        expect(azure.location).toBe("Azure example-vault-1");
        expect(AzureBackend.locationOf(VAULT_URL)).toBe("Azure example-vault-1");
        expect(azure.namesIgnoreCase).toBe(true);
        expect(fakeKeyVault.clients).toEqual([]);
        expect(fakeKeyVault.credentials).toEqual([]);
    });

    it("AC-F04-11: has no setup check, so no AWS profile is needed", () => {
        expect((backend() as { setupProblem?: unknown }).setupProblem).toBeUndefined();
    });

    it("AC-F04-12: builds one credential with the tenant and one client, on first use", async () => {
        const azure = backend(TENANT);
        fakeKeyVault.seed("hush-app", "{}");

        await azure.read("hush-app");
        await azure.listNames("hush-");

        expect(fakeKeyVault.credentials).toEqual([{ tenantId: TENANT }]);
        expect(fakeKeyVault.clients).toEqual([VAULT_URL]);
    });

    it("passes an upper-case tenant ID lowercased to the credential and the sign-in hint", async () => {
        const azure = backend("ABCDEF00-1111-2222-3333-44444444AAAA");
        fakeKeyVault.failOn("getSecret", () => credentialError("CredentialUnavailableError"));

        const { message } = await failure(azure.read("hush-app"));

        const tenant = "abcdef00-1111-2222-3333-44444444aaaa";
        expect(fakeKeyVault.credentials).toEqual([{ tenantId: tenant }]);
        expect(message).toBe(`You are not signed in to Azure. Run az login --tenant ${tenant} and try again.`);
    });

    it("AC-F04-14: without a tenant, the default credential gets no options and finds the sign-in itself", async () => {
        await backend().listNames("hush-");

        expect(fakeKeyVault.credentials).toEqual([{}]);
    });

    it("AC-F04-13: offers no grant or revoke and names both roles in its access hint", () => {
        const azure = backend();

        expect(azure.grantAccess).toBeUndefined();
        expect(azure.revokeAccess).toBeUndefined();
        expect(azure.accessHint()).toContain('"Key Vault Secrets User"');
        expect(azure.accessHint()).toContain('"Key Vault Secrets Officer"');
    });
});

describe("AC-F04-5: names (BR-06)", () => {
    const invalid = [
        ["an underscore", "hush-decix_website", "hush-decix_website"],
        ["128 characters", `hush-${"a".repeat(123)}`, `hush-${"a".repeat(123)}`],
        ["a dot", "hush-shop.prod", "hush-shop.prod"],
        ["an umlaut", "hush-müller", "hush-müller"],
        ["a control character", "hush-shop\u001b[2J", "hush-shop\\u001b[2J"],
    ];

    it.each(invalid)("refuses a name with %s in read, write and delete without calling Azure", async (_, name, shown) => {
        const azure = backend();

        for (const call of [
            () => azure.read(name),
            () => azure.write(name, "{}"),
            () => azure.delete(name),
            () => azure.delete(name, { force: true }),
            () => azure.checkWrite(name, "{}"),
        ]) {
            const { kind, message } = await failure(call);
            expect(kind).toBe("invalidName");
            expect(message).toBe(
                `The name ${shown} can't be used in Azure Key Vault.\n   A name has 1 to 127 characters, the hush- prefix included, and only letters (A-Z, a-z), digits (0-9) and hyphens.`
            );
            // The hint's line break is the only control character.
            expect(message.replace("\n   ", " ")).not.toMatch(/[\u0000-\u001f]/);
        }
        expect(fakeKeyVault.calls).toEqual([]);
        expect(fakeKeyVault.clients).toEqual([]);
    });

    it("accepts a name of 127 characters", async () => {
        const name = `hush-${"a".repeat(122)}`;

        expect(await backend().write(name, "{}")).toBe("created");
    });
});

describe("AC-F04-6: sizes (BR-07)", () => {
    it("writes a value of exactly 25,000 bytes", async () => {
        expect(await backend().write("hush-app", "a".repeat(MAX_VALUE_BYTES))).toBe("created");
    });

    it.each([
        ["25,001 ASCII characters", "a".repeat(25_001), "25,001"],
        ["12,501 two-byte characters", "ä".repeat(12_501), "25,002"],
    ])("refuses %s, naming size and limit, without calling Azure", async (_, value, size) => {
        const azure = backend();

        for (const call of [() => azure.write("hush-app", value), () => azure.checkWrite("hush-app", value)]) {
            const { kind, message } = await failure(call);
            expect(kind).toBe("tooLarge");
            expect(message).toBe(
                `The secret hush-app is ${size} bytes, but Azure Key Vault takes at most 25,000 bytes (UTF-8) per secret.`
            );
        }
        expect(fakeKeyVault.calls).toEqual([]);
    });
});

describe("reading and writing", () => {
    it("tells created from updated, ignoring the case of the name", async () => {
        const azure = backend();

        expect(await azure.write("hush-App", "first")).toBe("created");
        expect(await azure.write("hush-app", "second")).toBe("updated");
        expect(await azure.read("HUSH-APP")).toBe("second");
    });

    it("AC-F04-15: names the entry and the vault when it doesn't exist", async () => {
        expect(await failure(backend().read("hush-missing"))).toEqual({
            kind: "notFound",
            message: "Azure Key Vault example-vault-1 has no secret hush-missing.",
        });
    });

    it("AC-F04-8: reports a soft-deleted entry with its purge date and both ways out", async () => {
        const purgeDate = new Date(Date.now() + 30 * DAY);
        fakeKeyVault.seedDeleted("hush-app", purgeDate);

        for (const call of [() => backend().read("hush-app"), () => backend().write("hush-app", "{}")]) {
            const { kind, message } = await failure(call);
            expect(kind).toBe("softDeleted");
            expect(message).toBe(
                `The secret hush-app in Azure Key Vault example-vault-1 is deleted, and its name stays taken until ${DateFormatter.formatDate(
                    purgeDate
                )}.\n   To recover it: az keyvault secret recover --vault-name example-vault-1 --name hush-app (or in the Azure portal)\n   To delete it for good, if purge protection is off: hush delete <key> --force`
            );
        }
    });

    it("reports a missing entry as not found if the role can't see deleted entries", async () => {
        fakeKeyVault.seedDeleted("hush-app", new Date(Date.now() + DAY));
        fakeKeyVault.failOn("getDeletedSecret", () => restError(403, "Forbidden", "Caller is not authorized."));

        expect((await failure(backend().read("hush-app"))).kind).toBe("notFound");
    });

    it("reports a soft-deleted name on write without a date if the role can't see deleted entries", async () => {
        fakeKeyVault.seedDeleted("hush-app", new Date(Date.now() + DAY));
        fakeKeyVault.failOn("getDeletedSecret", () => restError(403, "Forbidden", "Caller is not authorized."));

        const { kind, message } = await failure(backend().write("hush-app", "{}"));
        expect(kind).toBe("softDeleted");
        expect(message).toContain("its name stays taken until the vault's retention period ends.");
    });

    it.each([
        ["found", () => fakeKeyVault.seed("hush-app", "{}"), "updated"],
        ["didn't find", () => undefined, "created"],
    ] as const)("write uses what the last read %s instead of reading the entry again", async (_, setup, result) => {
        setup();
        const azure = backend();
        await azure.read("hush-app").catch(() => undefined);
        fakeKeyVault.calls = [];

        expect(await azure.write("HUSH-APP", "{}")).toBe(result);
        expect(methods()).toEqual(["setSecret"]);
    });

    it("write asks the vault for a name no read in this run saw", async () => {
        fakeKeyVault.seed("hush-app", "{}");
        const azure = backend();
        await azure.read("hush-other").catch(() => undefined);
        fakeKeyVault.calls = [];

        expect(await azure.write("hush-app", "{}")).toBe("updated");
        expect(methods()).toEqual(["getSecret", "setSecret"]);
    });

    it("a delete in between makes write ask the vault again", async () => {
        fakeKeyVault.seed("hush-app", "{}");
        const azure = backend();
        await azure.read("hush-app");
        await azure.delete("hush-app", { force: true });
        fakeKeyVault.calls = [];

        expect(await azure.write("hush-app", "{}")).toBe("created");
        expect(methods()).toEqual(["getSecret", "setSecret"]);
    });

    it("writes the value unchanged", async () => {
        const value = JSON.stringify({ message: "m", version: 1, updated_at: "2026-11-19T10:00:00.000Z", secrets: [{ key: "EXAMPLE", value: "ä \"quoted\"\nnext" }] });

        await backend().write("hush-app", value);

        expect(fakeKeyVault.secret("hush-app")?.value).toBe(value);
    });
});

describe("AC-F04-4: listing", () => {
    it("lists exactly the names with the prefix across pages, in any case", async () => {
        for (let i = 1; i <= 29; i++) {
            fakeKeyVault.seed(`hush-example-${i}`, "{}");
        }
        fakeKeyVault.seed("HUSH-Example-30", "{}");
        fakeKeyVault.seed("hushed-token", "{}");
        fakeKeyVault.seed("other-example", "{}");
        fakeKeyVault.pageSize = 12;

        const names = await backend().listNames("hush-");

        expect(fakeKeyVault.pagesListed).toBe(3);
        expect(names).toHaveLength(30);
        expect(names).toContain("HUSH-Example-30");
        expect(names).not.toContain("hushed-token");
        expect(names).not.toContain("other-example");
    });
});

describe("AC-F04-7: deleting (BR-08)", () => {
    it("soft-deletes and reports the purge date", async () => {
        fakeKeyVault.seed("hush-app", "{}");
        fakeKeyVault.retentionDays = 7;

        const result = await backend().delete("hush-app");

        expect(result.deletionDate).toEqual(fakeKeyVault.deletedSecret("hush-app")?.scheduledPurgeDate);
        expect(result.deletionDate!.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
        expect(result.purgeRefused).toBeUndefined();
    });

    it("purges with force, so the name is free right away", async () => {
        const azure = backend();
        fakeKeyVault.seed("hush-app", "{}");

        expect(await azure.delete("hush-app", { force: true })).toEqual({});

        expect(fakeKeyVault.deletedSecret("hush-app")).toBeUndefined();
        expect(await azure.write("hush-app", "{}")).toBe("created");
    });

    it("purges an entry that was soft-deleted before with force", async () => {
        fakeKeyVault.seedDeleted("hush-app", new Date(Date.now() + DAY));

        expect(await backend().delete("hush-app", { force: true })).toEqual({});
        expect(fakeKeyVault.deletedSecret("hush-app")).toBeUndefined();
    });

    it("refuses to soft-delete an entry again and names its purge date", async () => {
        const purgeDate = new Date(Date.now() + DAY);
        fakeKeyVault.seedDeleted("hush-app", purgeDate);

        const { kind, message } = await failure(backend().delete("hush-app"));
        expect(kind).toBe("softDeleted");
        expect(message).toContain(DateFormatter.formatDate(purgeDate));
    });

    it.each([403, 409] as const)(
        "reports purgeRefused with the date when purge protection answers %i",
        async (status) => {
            fakeKeyVault.seed("hush-app", "{}");
            fakeKeyVault.purgeProtection = status;

            const result = await backend().delete("hush-app", { force: true });

            expect(result).toEqual({
                purgeRefused: true,
                deletionDate: fakeKeyVault.deletedSecret("hush-app")?.scheduledPurgeDate,
            });
            expect(result.deletionDate).toBeInstanceOf(Date);
        }
    );

    it("reports purgeRefused for an entry soft-deleted before, with its date", async () => {
        const purgeDate = new Date(Date.now() + DAY);
        fakeKeyVault.seedDeleted("hush-app", purgeDate);
        fakeKeyVault.purgeProtection = 403;

        expect(await backend().delete("hush-app", { force: true })).toEqual({ purgeRefused: true, deletionDate: purgeDate });
    });

    it.each([
        [
            "a missing role (its text names the purge action)",
            () => restError(403, "Forbidden", "Caller is not authorized to perform action on resource. Action: 'Microsoft.KeyVault/vaults/secrets/purge/action'"),
            'you may not purge secrets in Azure Key Vault example-vault-1 without the role "Key Vault Secrets Officer".',
        ],
        [
            "a conflict of another kind",
            () => restError(409, "Conflict", "The secret is currently being deleted."),
            "purging it in Azure Key Vault example-vault-1 failed (error code Conflict, HTTP 409).",
        ],
        [
            "the firewall",
            () => firewallError(),
            "the firewall of Azure Key Vault example-vault-1 blocks requests from this network address; ask its operators to allow it.",
        ],
        [
            "public network access that is disabled",
            () => publicAccessDisabledError(),
            "public network access to Azure Key Vault example-vault-1 is disabled; connect through the network the vault allows (VPN or private link), or ask its operators.",
        ],
        [
            "a missing role in a vault whose name contains purge-protection",
            () =>
                restError(
                    403,
                    "Forbidden",
                    "Caller is not authorized to perform action on resource.\r\nIf role assignments, deny assignments or role definitions were changed recently, please observe propagation time.\r\nCaller: appid=00000000-aaaa-bbbb-cccc-000000000000;oid=00000000-dddd-eeee-ffff-000000000000\r\nAction: 'Microsoft.KeyVault/vaults/secrets/purge/action'\r\nResource: '/subscriptions/00000000-1111-2222-3333-000000000000/resourcegroups/example-purge-protection-rg/providers/microsoft.keyvault/vaults/hush-purge-protection-test/secrets/hush-app'\r\nAssignment: (not found)\r\nVault: hush-purge-protection-test;location=westeurope"
                ),
            'you may not purge secrets in Azure Key Vault example-vault-1 without the role "Key Vault Secrets Officer".',
        ],
    ])("after the soft delete, doesn't take %s for purge protection and says why the purge failed", async (_, error, reason) => {
        fakeKeyVault.seed("hush-app", "{}");
        fakeKeyVault.failOn("purgeDeletedSecret", error);

        const result = await backend().delete("hush-app", { force: true });

        expect(result).toEqual({
            purgeRefused: true,
            purgeRefusedReason: expect.any(String),
            deletionDate: fakeKeyVault.deletedSecret("hush-app")?.scheduledPurgeDate,
        });
        expect(stripAnsi(result.purgeRefusedReason!)).toBe(reason);
        expect(result.deletionDate).toBeInstanceOf(Date);
    });

    it.each([
        ['Operation "purge" is not allowed because purge protection is enabled for this vault.'],
        ["Purge protection is enabled for this vault."],
    ])("knows purge protection by the text %j", async (text) => {
        fakeKeyVault.seed("hush-app", "{}");
        fakeKeyVault.failOn("purgeDeletedSecret", () => restError(403, "Forbidden", text));

        const result = await backend().delete("hush-app", { force: true });

        expect(result).toEqual({ purgeRefused: true, deletionDate: fakeKeyVault.deletedSecret("hush-app")?.scheduledPurgeDate });
    });

    it("AC-F04-15: reports a missing entry as not found if purge protection refuses the purge before Azure looks for it", async () => {
        // A typo in the key: nothing is active and nothing soft-deleted.
        fakeKeyVault.failOn("purgeDeletedSecret", () => restError(403, "Forbidden", 'Operation "purge" is not enabled for this vault.'));

        expect(await failure(backend().delete("hush-missing", { force: true }))).toEqual({
            kind: "notFound",
            message: "Secret hush-missing could not be deleted because Azure Key Vault example-vault-1 has no such secret.",
        });
        expect(methods()).toEqual(["beginDeleteSecret", "purgeDeletedSecret", "getDeletedSecret"]);
    });

    it("throws a purge failure for an entry soft-deleted before, as nothing was deleted", async () => {
        fakeKeyVault.seedDeleted("hush-app", new Date(Date.now() + DAY));
        fakeKeyVault.failOn("purgeDeletedSecret", () => restError(403, "Forbidden", "Caller is not authorized to perform action on resource."));

        expect((await failure(backend().delete("hush-app", { force: true }))).kind).toBe("accessDenied");
    });

    describe("waiting until the purge is done", () => {
        const waiting = () => new AzureBackend({ vaultUrl: VAULT_URL, purgeWait: { attempts: 3, delayMs: 0 } });
        const checks = () => methods().filter((method) => method === "getDeletedSecret").length;

        it("waits while the deleted entry is still there", async () => {
            fakeKeyVault.seed("hush-app", "{}");
            fakeKeyVault.purgeLag = 2;

            expect(await waiting().delete("hush-app", { force: true })).toEqual({});
            expect(checks()).toBe(3);
            expect(fakeKeyVault.deletedSecret("hush-app")).toBeUndefined();
        });

        it("keeps waiting after an error that isn't not found", async () => {
            fakeKeyVault.seed("hush-app", "{}");
            let calls = 0;
            fakeKeyVault.failOn("getDeletedSecret", () =>
                calls++ === 0 ? restError(503, "ServiceUnavailable", "try again") : undefined
            );

            expect(await waiting().delete("hush-app", { force: true })).toEqual({});
            expect(checks()).toBe(2);
        });

        it.each([
            ["the entry stays", () => (fakeKeyVault.purgeLag = Infinity)],
            ["every check fails", () => fakeKeyVault.failOn("getDeletedSecret", () => restError(503, "ServiceUnavailable", "try again"))],
        ])("reports purgePending after the last attempt when %s", async (_, setup) => {
            fakeKeyVault.seed("hush-app", "{}");
            setup();

            expect(await waiting().delete("hush-app", { force: true })).toEqual({ purgePending: true });
            expect(checks()).toBe(3);
        });

        it.each([
            ["a missing role", () => restError(403, "Forbidden", "Caller is not authorized to perform action on resource.")],
            ["a lost sign-in", () => credentialError("CredentialUnavailableError")],
            ["a 401", () => restError(401, "Unauthorized", "AKV10000: Request is missing a Bearer or PoP token.")],
        ])("stops waiting at %s and reports purgePending, as the purge went through", async (_, error) => {
            fakeKeyVault.seed("hush-app", "{}");
            fakeKeyVault.failOn("getDeletedSecret", error);

            expect(await waiting().delete("hush-app", { force: true })).toEqual({ purgePending: true });
            expect(checks()).toBe(1);
        });

        it("doesn't sleep after the last check", async () => {
            fakeKeyVault.seed("hush-app", "{}");
            fakeKeyVault.purgeLag = Infinity;
            const timeout = vi.spyOn(globalThis, "setTimeout");
            try {
                const azure = new AzureBackend({ vaultUrl: VAULT_URL, purgeWait: { attempts: 3, delayMs: 7 } });

                expect(await azure.delete("hush-app", { force: true })).toEqual({ purgePending: true });
                expect(checks()).toBe(3);
                expect(timeout.mock.calls.filter(([, ms]) => ms === 7)).toHaveLength(2);
            } finally {
                timeout.mockRestore();
            }
        });
    });

    it.each([false, true])("AC-F04-15: names the entry and the vault when it doesn't exist (force: %s)", async (force) => {
        expect(await failure(backend().delete("hush-missing", { force }))).toEqual({
            kind: "notFound",
            message: "Secret hush-missing could not be deleted because Azure Key Vault example-vault-1 has no such secret.",
        });
    });
});

describe("error kinds and messages", () => {
    it("knows a soft-deleted name by the inner code alone, whatever the text says", async () => {
        fakeKeyVault.failOn("setSecret", () =>
            keyVaultError(409, "Conflict", "Some reworded text.", "ObjectIsDeletedButRecoverable")
        );

        expect((await failure(backend().write("hush-app", "{}"))).kind).toBe("softDeleted");
    });

    const operations = [
        ["read", (azure: AzureBackend) => azure.read("hush-app")],
        ["write", (azure: AzureBackend) => azure.write("hush-app", "{}")],
        ["list", (azure: AzureBackend) => azure.listNames("hush-")],
        ["delete", (azure: AzureBackend) => azure.delete("hush-app")],
    ] as const;

    it.each([
        ["read", 'You may not read the secret hush-app in Azure Key Vault example-vault-1.\n   Reading needs the role "Key Vault Secrets User"; push and delete need "Key Vault Secrets Officer".'],
        ["write", 'You may not write the secret hush-app in Azure Key Vault example-vault-1.\n   Writing needs the role "Key Vault Secrets Officer".'],
        ["list", 'You may not list the secrets in Azure Key Vault example-vault-1.\n   Listing needs the role "Key Vault Secrets User".'],
        ["delete", 'You may not delete the secret hush-app in Azure Key Vault example-vault-1.\n   Deleting needs the role "Key Vault Secrets Officer".'],
    ])("AC-F04-10, AC-F04-18: a 403 on %s names the vault and the role", async (operation, message) => {
        fakeKeyVault.seed("hush-app", "{}");
        fakeKeyVault.failOn("*", () => restError(403, "Forbidden", "Caller is not authorized to perform action on resource."));
        const call = operations.find(([name]) => name === operation)![1];

        expect(await failure(call(backend()))).toEqual({ kind: "accessDenied", message });
    });

    it.each([
        ["read", "The vault blocks requests from this network address, so Hush! could not read the secret hush-app in Azure Key Vault example-vault-1.\n   Ask the vault's operators to allow it."],
        ["write", "The vault blocks requests from this network address, so Hush! could not write the secret hush-app in Azure Key Vault example-vault-1.\n   Ask the vault's operators to allow it."],
        ["list", "The vault blocks requests from this network address, so Hush! could not list the secrets in Azure Key Vault example-vault-1.\n   Ask the vault's operators to allow it."],
        ["delete", "The vault blocks requests from this network address, so Hush! could not delete the secret hush-app in Azure Key Vault example-vault-1.\n   Ask the vault's operators to allow it."],
    ])("a firewall block on %s is no missing role and doesn't quote Azure", async (operation, message) => {
        fakeKeyVault.seed("hush-app", "{}");
        fakeKeyVault.failOn("*", () => firewallError("Client address: 192.0.2.10"));
        const call = operations.find(([name]) => name === operation)![1];

        const result = await failure(call(backend()));
        expect(result).toEqual({ kind: "other", message });
        expect(result.message).not.toContain("192.0.2.10");
    });

    it.each([
        ["read", "The vault accepts no requests from the public network, so Hush! could not read the secret hush-app in Azure Key Vault example-vault-1.\n   Connect through the network the vault allows (VPN or private link), or ask its operators."],
        ["write", "The vault accepts no requests from the public network, so Hush! could not write the secret hush-app in Azure Key Vault example-vault-1.\n   Connect through the network the vault allows (VPN or private link), or ask its operators."],
        ["list", "The vault accepts no requests from the public network, so Hush! could not list the secrets in Azure Key Vault example-vault-1.\n   Connect through the network the vault allows (VPN or private link), or ask its operators."],
        ["delete", "The vault accepts no requests from the public network, so Hush! could not delete the secret hush-app in Azure Key Vault example-vault-1.\n   Connect through the network the vault allows (VPN or private link), or ask its operators."],
    ])("disabled public network access on %s is no missing role and doesn't quote Azure", async (operation, message) => {
        fakeKeyVault.seed("hush-app", "{}");
        fakeKeyVault.failOn("*", () => publicAccessDisabledError("Caller: ipaddress=192.0.2.10"));
        const call = operations.find(([name]) => name === operation)![1];

        const result = await failure(call(backend()));
        expect(result).toEqual({ kind: "other", message });
        expect(result.message).not.toContain("192.0.2.10");
    });

    it.each([
        ["the inner code ForbiddenByConnection", () => keyVaultError(403, "Forbidden", "Some reworded text.", "ForbiddenByConnection")],
        ["the code ForbiddenByConnection", () => restError(403, "ForbiddenByConnection", "Some reworded text.")],
        ["its text", () => restError(403, "Forbidden", "Public network access is disabled and request is not from a trusted service nor via an approved private link.")],
    ])("recognises disabled public network access by %s", async (_, error) => {
        fakeKeyVault.failOn("*", error);

        const { kind, message } = await failure(backend().listNames("hush-"));
        expect(kind).toBe("other");
        expect(message).toContain("The vault accepts no requests from the public network");
    });

    it("recognises a firewall block by its text if the inner code is missing", async () => {
        fakeKeyVault.failOn("*", () => restError(403, "Forbidden", "Client address is not authorized and caller is not a trusted service."));

        expect((await failure(backend().listNames("hush-"))).message).toContain("blocks requests from this network address");
    });

    const disabled =
        "The secret hush-app is disabled in Azure Key Vault example-vault-1.\n   Enable it in the Azure portal or with az keyvault secret set-attributes --vault-name example-vault-1 --name hush-app --enabled true.";

    it.each([
        ["read", (azure: AzureBackend) => azure.read("hush-app")],
        ["write", (azure: AzureBackend) => azure.write("hush-app", "{}")],
    ])("a disabled secret on %s is no missing role and says how to enable it", async (_, call) => {
        fakeKeyVault.seed("hush-app", "{}").disable("hush-app");

        expect(await failure(call(backend()))).toEqual({ kind: "other", message: disabled });
    });

    it.each([
        ["the inner code SecretDisabled", () => Object.assign(restError(403, "Forbidden", "denied"), { response: { parsedBody: { error: { innererror: { code: "SecretDisabled" } } } } })],
        ["the code SecretDisabled", () => restError(403, "SecretDisabled", "denied")],
        ["its text", () => restError(403, "Forbidden", "Operation get is not allowed on a disabled secret.")],
    ])("recognises a disabled secret by %s", async (_, error) => {
        fakeKeyVault.failOn("*", error);

        expect(await failure(backend().read("hush-app"))).toEqual({ kind: "other", message: disabled });
    });

    it("list shows a disabled secret as an error row, not as No access", async () => {
        fakeKeyVault.seed("hush-app", "{}").disable("hush-app");
        fakeKeyVault.seed("hush-locked", "{}");
        const forbidden = restError(403, "Forbidden", "Caller is not authorized to perform action on resource.");
        fakeKeyVault.failOn("getSecret", () =>
            fakeKeyVault.calls.at(-1)?.name === "hush-locked" ? forbidden : undefined
        );

        const result = await new ListCommand().setBackend(backend()).execute();

        const output = stripAnsi(result.output);
        expect(result.hasErrors).toBe(true);
        expect(output.split("\n").find((line) => line.includes("hush-app"))).toContain(
            "Can't be read: The secret hush-app is disabled in Azure Key Vault example-vault-1."
        );
        expect(output.split("\n").find((line) => line.includes("hush-locked"))).toContain("No access");
    });

    it.each([
        ["a 401", () => restError(401, "Unauthorized", "AKV10000: Request is missing a Bearer or PoP token.")],
        ["CredentialUnavailableError", () => credentialError("CredentialUnavailableError")],
        ["AuthenticationRequiredError", () => credentialError("AuthenticationRequiredError")],
        ["AggregateAuthenticationError", () => credentialError("AggregateAuthenticationError")],
    ])("AC-F04-9: %s means not signed in, with az login and the tenant", async (_, error) => {
        fakeKeyVault.failOn("*", error);

        for (const [, call] of operations) {
            expect(await failure(call(backend()))).toEqual({
                kind: "notSignedIn",
                message: "You are not signed in to Azure. Run az login and try again.",
            });
            expect(await failure(call(backend(TENANT)))).toEqual({
                kind: "notSignedIn",
                message: `You are not signed in to Azure. Run az login --tenant ${TENANT} and try again.`,
            });
        }
    });

    describe("a sign-in Azure refused", () => {
        afterEach(() => {
            vi.unstubAllEnvs();
        });

        const refused = "Azure refused the sign-in for Azure Key Vault example-vault-1.";

        it.each([
            ["an AuthenticationError", () => refusedSignInError()],
            [
                "an AggregateAuthenticationError holding one",
                () => Object.assign(credentialError("AggregateAuthenticationError"), { errors: [refusedSignInError()] }),
            ],
        ])("with the AZURE_* variables set: %s names the variables, not az login", async (_, error) => {
            vi.stubEnv("AZURE_CLIENT_ID", "00000000-aaaa-bbbb-cccc-000000000000");
            fakeKeyVault.failOn("*", error);

            for (const [, call] of operations) {
                expect(await failure(call(backend(TENANT)))).toEqual({
                    kind: "notSignedIn",
                    message:
                        `${refused}\n` +
                        "   Hush! signs in with the AZURE_* variables: check AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET (the client secret may have expired, for example).",
                });
            }
        });

        it("without the AZURE_* variables names the identity Hush! signs in with", async () => {
            vi.stubEnv("AZURE_CLIENT_ID", "");
            fakeKeyVault.failOn("*", () => refusedSignInError());

            expect(await failure(backend().read("hush-app"))).toEqual({
                kind: "notSignedIn",
                message: `${refused}\n   Check the identity Hush! signs in with (e.g. a managed identity), or ask the vault's operators.`,
            });
        });

        it("for another tenant than the tenantId of the project setting, says to take the vault's tenant", async () => {
            vi.stubEnv("AZURE_CLIENT_ID", "");
            fakeKeyVault.failOn("*", () => otherTenantError("99999999-8888-7777-6666-555555555555"));

            for (const [, call] of operations) {
                const { kind, message } = await failure(call(backend(TENANT)));
                expect(kind).toBe("notSignedIn");
                expect(message).toBe(
                    `${refused}\n` +
                        "   The sign-in is for another tenant than the vault's: set tenantId in hush.config.json to the vault's tenant.\n" +
                        "   The Azure portal shows it on the vault, or run az keyvault show --name example-vault-1 --query properties.tenantId."
                );
                expect(message).not.toContain("az login");
                expect(message).not.toContain("99999999-8888-7777-6666-555555555555");
            }
        });

        it("for another tenant than AZURE_TENANT_ID, says to set that to the vault's tenant", async () => {
            vi.stubEnv("AZURE_CLIENT_ID", "00000000-aaaa-bbbb-cccc-000000000000");
            // EnvironmentCredential wraps the tenant refusal into an AuthenticationError.
            fakeKeyVault.failOn("*", () =>
                refusedSignInError(
                    "The current credential is not configured to acquire tokens for tenant 99999999-8888-7777-6666-555555555555."
                )
            );

            expect(await failure(backend(TENANT).read("hush-app"))).toEqual({
                kind: "notSignedIn",
                message:
                    `${refused}\n` +
                    "   The sign-in is for another tenant than the vault's: set AZURE_TENANT_ID to the vault's tenant.\n" +
                    "   The Azure portal shows it on the vault, or run az keyvault show --name example-vault-1 --query properties.tenantId.",
            });
        });

        it("keeps the one-line az login hint when nobody is signed in, even with the AZURE_* variables set", async () => {
            vi.stubEnv("AZURE_CLIENT_ID", "00000000-aaaa-bbbb-cccc-000000000000");
            fakeKeyVault.failOn("*", () => credentialError("CredentialUnavailableError"));

            expect(await failure(backend(TENANT).read("hush-app"))).toEqual({
                kind: "notSignedIn",
                message: `You are not signed in to Azure. Run az login --tenant ${TENANT} and try again.`,
            });
        });
    });

    it.each([
        ["a status and a code", () => restError(500, "InternalServerError", "boom"), "Azure Key Vault answered with InternalServerError (HTTP 500)"],
        ["a status only", () => Object.assign(new Error("boom"), { statusCode: 503 }), "Azure Key Vault answered with HTTP 503"],
        ["a network error", () => Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }), "Azure Key Vault didn't answer (error code ENOTFOUND)"],
        ["no details", () => new Error("boom"), "Azure Key Vault didn't answer"],
        ["a code that isn't one", () => restError(500, "two words", "boom"), "Azure Key Vault answered with HTTP 500"],
    ])("reports other errors with %s first, written by Hush!", async (_, error, answer) => {
        fakeKeyVault.failOn("*", error);

        const { kind, message } = await failure(backend().read("hush-app"));
        expect(kind).toBe("other");
        expect(message).toBe(`${answer} when Hush! tried to read the secret hush-app in vault example-vault-1.`);
    });

    it("names the vault and what Hush! tried in other errors on list", async () => {
        fakeKeyVault.failOn("*", () => restError(500, "InternalServerError", "boom"));

        expect((await failure(backend().listNames("hush-"))).message).toBe(
            "Azure Key Vault answered with InternalServerError (HTTP 500) when Hush! tried to list the secrets in vault example-vault-1."
        );
    });

    it("list keeps the error code and HTTP status of an other error in a row of a long name", async () => {
        const name = "hush-shop-production-database-url";
        const vault = "kp-hush-vault-prod-weu01";
        fakeKeyVault.seed(name, "{}");
        fakeKeyVault.failOn("getSecret", () => restError(500, "InternalServerError", "boom"));

        const azure = new AzureBackend({ vaultUrl: `https://${vault}.vault.azure.net` });

        const result = await new ListCommand().setBackend(azure).execute();

        const row = stripAnsi(result.output)
            .split("\n")
            .find((line) => line.includes(name));
        expect(result.hasErrors).toBe(true);
        expect(row).toContain("Can't be read: Azure Key Vault answered with InternalServerError (HTTP 500) when");
    });

    describe("NFR-01-AC2: an Azure error text with a value marker is never shown", () => {
        const marker = "MARKER-3e8b1d";
        const errors = [
            ["401", () => restError(401, "Unauthorized", `token ${marker}`)],
            ["403", () => restError(403, "Forbidden", `denied ${marker}`)],
            ["404", () => restError(404, "SecretNotFound", `missing ${marker}`)],
            ["409", () => restError(409, "Conflict", `deleted but recoverable ${marker}`)],
            ["500", () => restError(500, "InternalServerError", `failed ${marker}`)],
            ["a credential error", () => credentialError("AggregateAuthenticationError", `no token ${marker}`)],
            ["a plain error", () => new Error(`plain ${marker}`)],
            ["a code with spaces", () => restError(500, `code ${marker}`, `failed ${marker}`)],
            ["a firewall block", () => firewallError(`Client address: ${marker}`)],
            ["a disabled secret", () => restError(403, "Forbidden", `Operation get is not allowed on a disabled secret. ${marker}`)],
            ["disabled public network access", () => publicAccessDisabledError(`Caller: ${marker}`)],
            ["a refused sign-in", () => refusedSignInError(`AADSTS7000222: ${marker}`)],
            ["a sign-in for another tenant", () => otherTenantError(marker)],
        ] as const;

        it.each(errors)("%s", async (_, error) => {
            fakeKeyVault.seed("hush-app", "{}");
            fakeKeyVault.failOn("*", error);

            for (const [, call] of operations) {
                const { message } = await failure(call(backend()));
                expect(message).not.toContain(marker);
            }
            const forced = await failure(backend().delete("hush-app", { force: true }));
            expect(forced.message).not.toContain(marker);
        });
    });
});
