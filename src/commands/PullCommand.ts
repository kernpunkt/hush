import path from "path";
import { writeFileSync } from "fs";
import chalk from "chalk";
import envDiff, { EnvDiffResult } from "../utils/envDiff.js";
import { quoteValue } from "../utils/envValue.js";
import BaseCommand from "./BaseCommand.js";
import LineReader from "../utils/LineReader.js";
import SecretEntry from "../@types/SecretEntry.js";
import PullCommandInput from "../@types/PullCommandInput.js";
import SecretPayloadManager from "../utils/SecretPayloadManager.js";
import DateFormatter from "../utils/DateFormatter.js";
import VersionManager from "../utils/VersionManager.js";

export type PullCommandOptions = {
  force?: boolean;
};

class PullCommand extends BaseCommand {
  private envFile: string;
  private force: boolean;
  private lineReader: LineReader;
  private versionManager: VersionManager;

  constructor(input: PullCommandInput) {
    super();
    this.key = input.key;
    this.envFile = path.resolve(input.envFile);
    this.force = input.force || false;
    this.versionManager = new VersionManager();
    this.lineReader = new LineReader();
  }

  public setLineReader(lineReader: LineReader): this {
    this.lineReader = lineReader;
    return this;
  }

  public async execute(): Promise<string | EnvDiffResult> {
    let currentLines: SecretEntry[];
    try {
      currentLines = this.lineReader.readLines(this.envFile);
    } catch {
      currentLines = [];
    }

    const filename = path.resolve(this.envFile);

    const secretString = await this.backend.read(this.getKey());
    if (!secretString) {
      throw new Error(
        `Secret ${chalk.bold(
          this.getKey()
        )} has no text value (SecretString) and can't be read by Hush.`
      );
    }

    const secretsOutput: SecretEntry[] = [];

    const secretPayload = new SecretPayloadManager().fromSecretString(
      secretString,
      this.getKey()
    );

    const { secrets } = secretPayload;

    for (const secret of secrets) {
      secretsOutput.push(secret as SecretEntry);
    }
    if (!this.force && currentLines.length) {
      const { added, removed, changed } = envDiff(currentLines, secretsOutput);

      if (added.length || removed.length || changed.length) {
        return { added, removed, changed };
      }
    }

    const secretLines: string[] = [
      `# Managed by Hush! as "${this.getKey()}"`,
      "",
    ];
    for (const secret of secretsOutput) {
      secretLines.push(`${secret.key}=${quoteValue(secret.value)}`);
    }

    // End with exactly one newline, so that a line appended later is an entry
    // of its own. Without entries, the empty line already ends the file.
    const content = secretLines.join("\n");
    writeFileSync(filename, content.endsWith("\n") ? content : `${content}\n`);

    this.versionManager.updateVersionsFile(
      VersionManager.versionName(this.getKey(), this.backend),
      secretPayload.version
    );

    return `
${chalk.green("Done!")}
${chalk.bold("Message: ")}${secretPayload.message}
${chalk.bold("Version: ")}${chalk.bold.cyan(secretPayload.version)}
${chalk.bold("Updated at: ")}${DateFormatter.formatDate(
      secretPayload.updated_at
    )}
Secrets successfully written to ${chalk.bold(path.basename(filename))}.
`;
  }
}

export default PullCommand;
