import "server-only";
import { z } from "zod";
import type { Registration } from "../../model";
import { cartoRows, liAccount, philadelphiaSource, provenance, responseDate, responseText } from "./philadelphia";

const record = z.object({ permitnumber: responseText, permittype: responseText.nullable(), permitissuedate: responseDate, status: responseText.nullable(), permitcompleteddate: responseDate });
export function permitsSource(registration: Registration["sources"][number]) {
  return philadelphiaSource(registration, source => async (context, deps) => {
    const match = await liAccount(context, deps);
    if (!match.account) return { status: "missing", reason: match.reason, facts: {} };
    const rows = await cartoRows(`SELECT permitnumber,permittype,permitissuedate,status,permitcompleteddate FROM permits WHERE opa_account_num='${match.account}' ORDER BY permitissuedate DESC NULLS LAST,permitnumber ASC LIMIT 21`, deps, 21);
    const parsed = rows.map(row => record.parse(row));
    return { status: "ready", facts: { "pa.permits": { key: "pa.permits", value: {
      records: parsed.slice(0, 20).map(row => ({ number: row.permitnumber, type: row.permittype, issuedDate: row.permitissuedate, status: row.status, completedDate: row.permitcompleteddate })), more: parsed.length === 21,
    }, provenance: provenance(source, match.account, deps) } } };
  });
}
