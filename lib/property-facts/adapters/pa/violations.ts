import "server-only";
import { z } from "zod";
import type { Registration } from "../../model";
import { cartoRows, liAccount, philadelphiaSource, provenance, responseDate, responseText } from "./philadelphia";

const record = z.object({ casenumber: responseText, violationnumber: responseText, violationcode: responseText.nullable(), violationcodetitle: responseText.nullable(), violationdate: responseDate, violationstatus: responseText.nullable(), violationresolutiondate: responseDate, casecreateddate: responseDate, casestatus: responseText.nullable() });
export function violationsSource(registration: Registration["sources"][number]) {
  return philadelphiaSource(registration, source => async (context, deps) => {
    const match = await liAccount(context, deps);
    if (!match.account) return { status: "missing", reason: match.reason, facts: {} };
    const rows = await cartoRows(`SELECT casenumber,violationnumber,violationcode,violationcodetitle,violationdate,violationstatus,violationresolutiondate,casecreateddate,casestatus FROM violations WHERE opa_account_num='${match.account}' ORDER BY violationdate DESC NULLS LAST,violationnumber ASC LIMIT 21`, deps, 21);
    const parsed = rows.map(row => record.parse(row));
    return { status: "ready", facts: { "pa.violations": { key: "pa.violations", value: {
      records: parsed.slice(0, 20).map(row => ({ caseNumber: row.casenumber, number: row.violationnumber, code: row.violationcode, title: row.violationcodetitle, date: row.violationdate, status: row.violationstatus, resolutionDate: row.violationresolutiondate, caseCreatedDate: row.casecreateddate, caseStatus: row.casestatus })), more: parsed.length === 21,
    }, provenance: provenance(source, match.account, deps) } } };
  });
}
