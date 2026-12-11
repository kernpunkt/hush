import { PolicyDocument, Statement } from "@thinkinglabs/aws-iam-policy";

export default function findStatementByArn(
  policy: PolicyDocument,
  iamARN: string
): Statement | void {
  if (!policy?.statements || !policy.statements.length) {
    return;
  }
  return policy.statements.find((statement) => {
    return statement.principals.find((principal) => {
      // A wildcard principal ("*") serialises to a plain string, not to { AWS: ... }.
      const json = principal.toJSON();
      return typeof json === "object" && json?.AWS === iamARN;
    });
  });
}
