// Only messages constructed by the owner schema scripts may cross this boundary.
// Driver and filesystem errors can contain credentials or connection details.
export class SchemaScriptError extends Error {}

export function schemaScriptFailed(error: unknown) {
  console.error(
    error instanceof SchemaScriptError
      ? error.message
      : "Plan schema operation failed; no database errors, source text or credentials are logged. Review the input and target locally.",
  );
  process.exitCode = 1;
}
