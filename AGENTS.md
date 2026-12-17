# AGENTS.md

Hush! (`hush-cli`) is a command line tool that stores the contents of `.env` files as secrets in the AWS Secrets Manager or an Azure Key Vault and retrieves them again. Developers add it to their own projects and run it there as `yarn hush …` or `npx hush …`.

The end-user docs therefore show `yarn` and `npx`, not `pnpm`. Keep those examples as they are; `pnpm` is only for working on this repo.

## Commands

Node 24 or newer (`engines` in `package.json`), pnpm 12.23.0 (`packageManager`). Install with `pnpm install --frozen-lockfile`.

| What                     | Command                                                                     |
| ------------------------ | --------------------------------------------------------------------------- |
| Build (`tsc` to `dist/`) | `pnpm build`                                                                |
| Lint                     | `pnpm eslint`                                                               |
| Unit tests               | `pnpm test` (Vitest, `test/unit/`)                                          |
| All checks, as in CI     | `pnpm build && pnpm eslint && pnpm test`                                    |
| Run the CLI              | `pnpm hush <command>` (builds, then runs), or `node dist/hush.js <command>` |

- `pnpm test:integration` runs `test/integration/` against a real AWS account and creates and deletes real secrets. **Never run it.**
- There is no app, server, port or screen: Hush! is a CLI. Start nothing and take no screenshots. Its output is text in the terminal; tests check it with `test/support/runHush.ts`.
- Running a command other than `--help` against a real backend needs cloud credentials and touches real secrets. Don't; use the unit tests instead.

## Structure

- `src/hush.ts` starts the CLI; `src/HushCommand.ts` defines the commands and options with `commander`.
- `src/commands/`: one class per command (`PushCommand`, `PullCommand`, …). Commands talk to a backend only through the interface `SecretBackend` in `src/backends/SecretBackend.ts`.
- `src/backends/aws/` and `src/backends/azure/`: the two backends. `backendTypes.ts` registers the backend types, `ProjectBackends.ts` picks the backend per key, `BackendError.ts` holds the error kinds that commands decide by.
- `src/config/ProjectConfig.ts`: reads and checks the project setting `hush.config.json` (which backends a project uses and which key lives where). It holds no secrets; projects commit it.
- `.hushrc.json`: the local version of each secret, written by `src/utils/VersionManager.ts` in the directory Hush! runs in.
- `src/utils/`: shared helpers. `src/@types/`: input and data types.
- `docs/`: the user docs, a [Retype](https://retype.com) site. `docs/backends/adding-a-backend.md` explains the backend interface for contributors; read it before you change a backend or add one.

Rules:

- A lint rule (`no-restricted-imports` in `eslint.config.js`, NFR-02) forbids imports of `@aws-sdk/*`, `@azure/*`, `@thinkinglabs/aws-iam-policy`, the backend folders and the AWS requests in `src/commands/`. Keep cloud code in the backends; never loosen the rule. A new backend adds its SDK and folder to the list.
- Errors from a cloud service become a `BackendError` with one of its kinds in the backend. Commands never check a service's own error names.
- ESM with `module: nodenext`: relative imports in `src/` end in `.js`, e.g. `import ProjectBackends from "./backends/ProjectBackends.js"`.
- Match the surrounding code. Add no dependency the work item doesn't need.

## Tests

- Unit tests live in `test/unit/`, mostly in folders that mirror `src/` (`commands/`, `backends/`, `config/`, `utils/`). Helpers are in `test/support/`.
- No test reaches a real cloud account. Mock AWS with `aws-sdk-client-mock` and `test/support/fakeSecretsManager.ts`, and Azure with `vi.mock` and `test/support/fakeKeyVault.ts` (its header shows how), as the existing tests do. `test/support/InMemoryBackend.ts` is a backend without a cloud for tests of commands.
- Every backend passes the shared tests in `test/unit/backends/contract.test.ts`.
- Add or adjust tests for every change of behavior.
- Existing tests keep their expectations unless the work item changes exactly that behavior. Import paths and mock setup may change.
- `test/unit/compat/v4_1_0.test.ts` compares the output with that of Hush! 4.1.0 (`__snapshots__/v4_1_0.txt`). Never run Vitest with `-u`: a difference is a compatibility break, not an outdated snapshot. If the work item changes exactly that output, edit only the affected lines by hand, as the comment at the top of the test explains.
- ESLint and Prettier skip `test/`. Match the style of the test file you edit.
- Don't skip, loosen or delete a failing check or test to make it pass.

## Security

- Never print, log or put into an error message the value of a secret, unless that is what the command is for: `cat` shows a secret, `pull` writes it into the `.env` file.
- Never commit `.env*` files or `.hushrc.json` (both are in `.gitignore`), and never copy them in from elsewhere.
- No credentials, tokens or real secret values in code, tests, fixtures or docs. Use made-up values only, such as `example-vault` or `API_KEY=example`.
- `hush.config.json` holds no credentials: the backends find them the way the cloud tools do (AWS profile, Azure login). Never add a field for them.

## Docs

- `docs/getting-started/` and `docs/commands/` are for people who use Hush! in their projects. `docs/backends/` covers backends, the project setting and moving secrets.
- A change to what a command does, prints or accepts updates its page in `docs/commands/` in the same PR, and `README.md` if it is affected. A change to backends or `hush.config.json` updates the page in `docs/backends/`.

## Conventions

- Commits follow [Conventional Commits](https://www.conventionalcommits.org) (`@commitlint/config-conventional`): `type: description`, no ticket id in the message.
- The type decides the release: `feat` → minor, `fix` and `perf` → patch, a breaking change (`feat!:` or `BREAKING CHANGE:`) → major; `docs`, `test`, `refactor`, `build`, `ci` and `chore` release nothing. semantic-release runs only in the public repo `kernpunkt/hush`, not here.
- Releases to `kernpunkt/hush` and the sync back are done by the maintainers, as described in `RELEASING.md`. Agents never push to the remote `public` and never open PRs in `kernpunkt/hush`.
- Husky runs commitlint on the message and, before each commit, lint-staged (ESLint `--fix` and Prettier on the staged files) and `pnpm test`. Never commit with `--no-verify`.
- Prettier (`.prettierrc`): 2 spaces, double quotes, semicolons, trailing commas `es5`, 80 columns. Format only the files you change, never a whole folder, and keep untouched lines as they are.
- `pnpm-lock.yaml` is in `.prettierignore`: change it only through `pnpm install` / `pnpm add`, never by hand or with a formatter.
- CI (`.github/workflows/test.yml`) runs `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm eslint` and `pnpm test` on Node 24 for every pull request.
