import { PolicyDocument } from "@thinkinglabs/aws-iam-policy";

export default function removeStatementByArn(
  policy: PolicyDocument,
  iamARN: string
) {
  policy.statements.forEach((statement, index) => {
    if (
      statement.principals.find((principal) => {
        // A wildcard principal ("*") serialises to a plain string, not to { AWS: ... }.
        const json = principal.toJSON();
        return typeof json === "object" && json?.AWS === iamARN;
      })
    ) {
      policy.statements.splice(index, 1);
    }
  });
  return policy;
}
