import { afterEach,describe,expect,it,vi } from "vitest";
const session=vi.hoisted(() => ({current:null as null|{user:{id:string;email:string;name:string};session:{id:string}}}));
vi.mock("../../lib/auth",() => ({getSession:async () => session.current}));
import { requireRulesAdmin, registerPublicSource, ingestPublicSource, rulesOverview, requireRulesOrigin, settlePublicReservation } from "../../lib/state-rules/admin";
import AdminPage, {maxDuration} from "../../app/admin/state-rules/page";
import { setTestRequestHeaders } from "../helpers/request-headers";

describe("docs/specs/state-rules.md and docs/specs/ci-hardening.md · RLT-28: owner-only ingestion administration",() => {
  afterEach(() => {vi.unstubAllEnvs();session.current=null;setTestRequestHeaders(new Headers());});
  it("compares the configured and authenticated email case-insensitively",async () => {
    vi.stubEnv("RULES_ADMIN_EMAIL"," Owner@Example.COM ");session.current={user:{id:"owner",email:"OWNER@example.com",name:"Owner"},session:{id:"session"}};
    expect((await requireRulesAdmin()).user.id).toBe("owner");
  });
  it.each(["","not-an-email","other@example.com"])("denies invalid, unset or different admin config %s",async (email) => {
    vi.stubEnv("RULES_ADMIN_EMAIL",email);session.current={user:{id:"buyer",email:"buyer@example.com",name:"Buyer"},session:{id:"session"}};
    await expect(requireRulesAdmin()).rejects.toThrow("NEXT_NOT_FOUND");
  });
  it("denies non-admin page, query, registration and ingestion before DB or network",async () => {
    vi.stubEnv("RULES_ADMIN_EMAIL","owner@example.com");session.current={user:{id:"buyer",email:"buyer@example.com",name:"Buyer"},session:{id:"session"}};
    for(const operation of [() => AdminPage(),() => rulesOverview(),() => registerPublicSource({}),() => ingestPublicSource({}),() => settlePublicReservation({})]) await expect(operation()).rejects.toThrow("NEXT_NOT_FOUND");
  });
  it("signed-out requests follow login with the admin callback",async () => {
    await expect(requireRulesAdmin()).rejects.toThrow("NEXT_REDIRECT");
  });
  it("requires the configured same origin for all mutations",async () => {
    vi.stubEnv("BETTER_AUTH_URL","https://realti.example.com");
    setTestRequestHeaders(new Headers({origin:"https://evil.example"}));
    await expect(requireRulesOrigin()).rejects.toThrow("origin_denied");
    setTestRequestHeaders(new Headers({origin:"https://realti.example.com"}));
    await expect(requireRulesOrigin()).resolves.toBeUndefined();
  });
  it.each(["BETTER_AUTH_URL", "DATABASE_URL"])("checks the core contract before mutations: %s", async name => {
    vi.stubEnv(name, "");
    setTestRequestHeaders(new Headers({origin:"http://localhost:3000"}));
    await expect(requireRulesOrigin()).rejects.toThrow(name);
  });
  it("returns disabled to the owner without opening a database connection",async () => {
    vi.stubEnv("RULES_ADMIN_EMAIL","owner@example.com");vi.stubEnv("BETTER_AUTH_URL","https://realti.example.com");vi.stubEnv("RULES_LIVE_ENABLED","false");vi.stubEnv("DATABASE_URL","postgresql://fixture:fixture@127.0.0.1:1/realti_fixture");
    session.current={user:{id:"owner",email:"owner@example.com",name:"Owner"},session:{id:"session"}};
    setTestRequestHeaders(new Headers({origin:"https://realti.example.com"}));
    expect(await ingestPublicSource({sourceId:"public-pdf",requestId:crypto.randomUUID(),expectedLastAttemptAt:null})).toMatchObject({status:"disabled",code:"live_disabled"});
  });

  it("reserves a bounded admin runtime for preflight and provider work",()=>{expect(maxDuration).toBe(180);});

});
