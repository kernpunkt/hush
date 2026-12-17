import SecretEntry from "../@types/SecretEntry.js";

export type EnvDiffResult = {
  changed: string[];
  added: string[];
  removed: string[];
};

export function isEnvDiffResult(item: any): item is EnvDiffResult {
  return (
    (item as EnvDiffResult).added !== undefined &&
    (item as EnvDiffResult).removed !== undefined &&
    (item as EnvDiffResult).changed !== undefined
  );
}

export default function envDiff(
  currentSecrets: SecretEntry[],
  newSecrets: SecretEntry[]
): EnvDiffResult {
  const line = (item: SecretEntry) => `${item.key}="${item.value}"`;
  const currentValues = new Map(
    currentSecrets.map((item) => [item.key, item.value])
  );
  const newKeys = new Set(newSecrets.map((item) => item.key));

  const added = newSecrets
    .filter((item) => !currentValues.has(item.key))
    .map(line);
  const removed = currentSecrets
    .filter((item) => !newKeys.has(item.key))
    .map(line);
  const changed = newSecrets
    .filter(
      (item) =>
        currentValues.has(item.key) &&
        currentValues.get(item.key) !== item.value
    )
    .map(line);

  return {
    added,
    removed,
    changed,
  };
}
