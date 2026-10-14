import { passkey as passkeyPlugin } from "@better-auth/passkey";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { authSchema, passkey } from "../../lib/db/schema";

describe("docs/specs/sign-in-and-account.md: the passkey table", () => {
  it("has every field the passkey plugin reads, under the plugin's own names", () => {
    const fields = passkeyPlugin().schema.passkey.fields;
    const columns = getTableConfig(passkey).columns;
    const byKey = Object.fromEntries(Object.entries(passkey).filter(([, value]) => columns.includes(value as never)));
    expect(Object.keys(byKey).sort()).toEqual(["id", ...Object.keys(fields)].sort());
    for (const [key, field] of Object.entries(fields)) {
      expect({ key, notNull: byKey[key]?.notNull }).toEqual({ key, notNull: field.required === true });
    }
    expect(authSchema.passkey).toBe(passkey);
  });

  it("names its columns in snake case, with a unique credential id and an index on user_id", () => {
    const config = getTableConfig(passkey);
    expect(Object.fromEntries(config.columns.map((column) => [column.name, column.columnType]))).toEqual({
      id: "PgText",
      name: "PgText",
      public_key: "PgText",
      user_id: "PgText",
      credential_id: "PgText",
      counter: "PgInteger",
      device_type: "PgText",
      backed_up: "PgBoolean",
      transports: "PgText",
      created_at: "PgTimestamp",
      aaguid: "PgText",
    });
    expect(config.columns.find((column) => column.name === "credential_id")?.isUnique).toBe(true);
    expect(config.indexes.map((index) => index.config.name)).toEqual(["passkey_user_id_idx"]);
    const [userFk] = config.foreignKeys;
    expect(config.foreignKeys).toHaveLength(1);
    expect(userFk?.onDelete).toBe("cascade");
    expect(userFk?.reference().foreignTable).toBe(authSchema.user);
  });
});
