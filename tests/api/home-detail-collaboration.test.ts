import { and, eq, isNull } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { comments, homes, householdNotes, memberships, searches } from "../../lib/db/schema";
import { addComment, addHouseholdNote } from "../../lib/homes/collaborate";
import { commentResponseSchema, householdNoteResponseSchema } from "../../lib/api/v1/home-detail";
import { apiFixture, apiRoles, readServerResponse, type ApiRole } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import * as admission from "../../lib/api/v1/home-detail-admission";
import { saveHome } from "../../lib/homes/commands";
import { testRequestHeaders } from "../helpers/request-headers";

vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
type Fixture=Awaited<ReturnType<typeof apiFixture>>;
type Handler=(request:Request,context:{params:Promise<{searchId:string;homeId:string;commentId?:string;noteId?:string}>})=>Promise<Response>;
async function routes(){
  const root="../../app/api/v1/searches/[searchId]/homes/[homeId]/";
  const [commentsRoute,commentRoute,notesRoute,noteRoute]=await Promise.all(["comments/route","comments/[commentId]/route","household-notes/route","household-notes/[noteId]/route"].map(path=>import(root+path).catch(()=>({}))));
  return {postComment:commentsRoute.POST as Handler,deleteComment:commentRoute.DELETE as Handler,postNote:notesRoute.POST as Handler,editNote:noteRoute.PATCH as Handler,deleteNote:noteRoute.DELETE as Handler};
}
function request(f:Fixture,role:ApiRole,method:string,body?:string){
  return nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes/${f.homeId}`,{method,headers:{"X-Realti-App":"0.2.0/1",...(role==="anonymous"?{}:{cookie:f.actors[role].cookie})}}),body===undefined?[]:[new TextEncoder().encode(body)]);
}
const context=(f:Fixture,extra:{commentId?:string;noteId?:string;homeId?:string;searchId?:string}={})=>({params:Promise.resolve({searchId:f.searchId,homeId:f.homeId,...extra})});
const invalidations=(f:Fixture)=>[[`/s/${f.searchId}/homes/${f.homeId}`],[`/s/${f.searchId}`]];
function refusal(role:ApiRole,notes=false){return role==="anonymous"?{status:401,code:"unauthenticated"}:role==="removed"||role==="nonmember"||notes&&(role==="family"||role==="realtor")?{status:404,code:"not_found"}:null;}
async function comment(f:Fixture){const result=await addComment(f.actors.partner.userId,f.searchId,f.homeId,"Public comment");if(!result.ok)throw new Error(result.code);return result.commentId;}
async function note(f:Fixture){const result=await addHouseholdNote(f.actors.partner.userId,f.searchId,f.homeId,"Private note");if(!result.ok)throw new Error(result.code);return result.noteId;}

describe("docs/specs/native-apps.md — home detail collaboration and cache parity",()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.mocked(revalidatePath).mockClear();});

  it("posts comments through the real adapter for all current roles with only a public receipt",async()=>{
    const f=await apiFixture(),api=await routes();expect(api.postComment).toBeTypeOf("function");
    for(const role of apiRoles){
      vi.mocked(revalidatePath).mockClear();
      const response=await api.postComment(request(f,role,"POST",JSON.stringify({body:"  Public text  "})),context(f));
      const denied=refusal(role);
      expect(response.status,role).toBe(denied?.status??200);
      const raw=await readServerResponse(response,commentResponseSchema,["commentId"]);
      if(denied)expect(raw).toEqual({ok:false,code:denied.code});
      else{
        if(!raw.ok)throw new Error(raw.code);
        expect((await f.db.select().from(comments).where(eq(comments.id,raw.data.commentId)))[0]).toMatchObject({body:"Public text",authorUserId:f.actors[role as Exclude<ApiRole,"anonymous">].userId,authorRole:role});
      }
      expect(vi.mocked(revalidatePath).mock.calls).toEqual(denied?[]:invalidations(f));
    }
  });

  it("soft-deletes comments only for their author or the buyer, with no restore endpoint",async()=>{
    const f=await apiFixture(),api=await routes();expect(api.deleteComment).toBeTypeOf("function");
    for(const role of apiRoles){
      const commentId=await comment(f);vi.mocked(revalidatePath).mockClear();
      const denied=refusal(role)??(role!=="buyer"&&role!=="partner"?{status:403,code:"forbidden"}:null);
      const response=await api.deleteComment(request(f,role,"DELETE"),context(f,{commentId}));
      expect(response.status,role).toBe(denied?.status??200);
      expect(await readServerResponse(response,commentResponseSchema,["commentId"])).toEqual(denied?{ok:false,code:denied.code}:{ok:true,data:{commentId}});
      const [row]=await f.db.select().from(comments).where(eq(comments.id,commentId));
      expect(row.deletedAt!==null).toBe(!denied);expect(vi.mocked(revalidatePath).mock.calls).toEqual(denied?[]:invalidations(f));
      if(!denied){vi.mocked(revalidatePath).mockClear();expect((await api.deleteComment(request(f,role,"DELETE"),context(f,{commentId}))).status).toBe(404);expect(revalidatePath).not.toHaveBeenCalled();}
    }
  });

  it("creates household notes for buyer and partner while hidden roles get not_found before body access",async()=>{
    const f=await apiFixture(),api=await routes();expect(api.postNote).toBeTypeOf("function");
    for(const role of apiRoles){
      vi.mocked(revalidatePath).mockClear();const input=request(f,role,"POST",JSON.stringify({body:"  Private text  "})),body=vi.spyOn(input,"body","get");
      const denied=refusal(role,true),response=await api.postNote(input,context(f));
      expect(response.status,role).toBe(denied?.status??200);
      const raw=await readServerResponse(response,householdNoteResponseSchema,["noteId"]);
      if(denied){expect(raw).toEqual({ok:false,code:denied.code});expect(body).not.toHaveBeenCalled();}
      else{if(!raw.ok)throw new Error(raw.code);expect((await f.db.select().from(householdNotes).where(eq(householdNotes.id,raw.data.noteId)))[0]).toMatchObject({body:"Private text",authorRole:role});}
      body.mockRestore();expect(vi.mocked(revalidatePath).mock.calls).toEqual(denied?[]:invalidations(f));
    }
  });

  it("edits a household note only for its author and preserves its recorded author",async()=>{
    const f=await apiFixture(),api=await routes();expect(api.editNote).toBeTypeOf("function");
    for(const role of apiRoles){
      const noteId=await note(f);vi.mocked(revalidatePath).mockClear();
      const denied=refusal(role,true)??(role!=="partner"?{status:403,code:"forbidden"}:null);
      const response=await api.editNote(request(f,role,"PATCH",JSON.stringify({body:"  Updated note  "})),context(f,{noteId}));
      expect(response.status,role).toBe(denied?.status??200);
      expect(await readServerResponse(response,householdNoteResponseSchema,["noteId"])).toEqual(denied?{ok:false,code:denied.code}:{ok:true,data:{noteId}});
      expect((await f.db.select().from(householdNotes).where(eq(householdNotes.id,noteId)))[0]).toMatchObject({body:denied?"Private note":"Updated note",authorRole:"partner",authorUserId:f.actors.partner.userId});
      expect(vi.mocked(revalidatePath).mock.calls).toEqual(denied?[]:invalidations(f));
    }
  });

  it("deletes household notes only for their author or buyer and accepts Next's empty DELETE stream",async()=>{
    const f=await apiFixture(),api=await routes();expect(api.deleteNote).toBeTypeOf("function");
    for(const role of apiRoles){
      const noteId=await note(f);vi.mocked(revalidatePath).mockClear();
      const denied=refusal(role,true),response=await api.deleteNote(request(f,role,"DELETE"),context(f,{noteId}));
      expect(response.status,role).toBe(denied?.status??200);
      expect(await readServerResponse(response,householdNoteResponseSchema,["noteId"])).toEqual(denied?{ok:false,code:denied.code}:{ok:true,data:{noteId}});
      expect((await f.db.select().from(householdNotes).where(eq(householdNotes.id,noteId))).length).toBe(denied?1:0);
      expect(vi.mocked(revalidatePath).mock.calls).toEqual(denied?[]:invalidations(f));
    }
  });

  it.each(["postComment","postNote","editNote"] as const)("keeps strict %s inputs while applying the 2000-character limit after trimming",async method=>{
    const f=await apiFixture(),api=await routes(),noteId=await note(f),role=method==="editNote"?"partner":"buyer";
    for(const body of ["{",JSON.stringify({body:""}),JSON.stringify({body:"   "}),JSON.stringify({body:"x".repeat(2001)}),JSON.stringify({body:12}),JSON.stringify({body:"Text",authorUserId:f.actors.buyer.userId})]){
      const response=await api[method](request(f,role,method==="editNote"?"PATCH":"POST",body),context(f,method==="editNote"?{noteId}:{}));
      expect(response.status).toBe(400);expect(await response.json()).toEqual({ok:false,code:"validation",field:"body"});
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    const response=await api[method](request(f,role,method==="editNote"?"PATCH":"POST",JSON.stringify({body:" ".repeat(100)+"x".repeat(2000)+" ".repeat(100)})),context(f,method==="editNote"?{noteId}:{}));
    expect(response.status).toBe(200);const raw=await response.json();
    if(method==="postComment")expect((await f.db.select().from(comments).where(eq(comments.id,raw.data.commentId)))[0].body).toBe("x".repeat(2000));
    else expect((await f.db.select().from(householdNotes).where(eq(householdNotes.id,raw.data.noteId)))[0].body).toBe("x".repeat(2000));
    expect(vi.mocked(revalidatePath).mock.calls).toEqual(invalidations(f));
  });

  it.each(["postComment","postNote","editNote"] as const)("bounds actual streamed UTF-8 bytes for %s despite a forged length",async method=>{
    const f=await apiFixture(),api=await routes(),noteId=await note(f),role=method==="editNote"?"partner":"buyer";
    const body=JSON.stringify({body:"Public ✨ text"}),exact=body+" ".repeat(65536-Buffer.byteLength(body,"utf8"));
    const blocked=request(f,role,method==="editNote"?"PATCH":"POST",exact+" ");blocked.headers.set("content-length","1");
    const rejected=await api[method](blocked,context(f,method==="editNote"?{noteId}:{}));
    expect(rejected.status).toBe(400);expect(await rejected.json()).toEqual({ok:false,code:"validation",field:"body"});
    expect(revalidatePath).not.toHaveBeenCalled();
    const allowed=await api[method](request(f,role,method==="editNote"?"PATCH":"POST",exact),context(f,method==="editNote"?{noteId}:{}));
    expect(allowed.status).toBe(200);expect(vi.mocked(revalidatePath).mock.calls).toEqual(invalidations(f));
  });

  it("checks all collaboration role and hidden-note refusals before touching malformed bodies",async()=>{
    const f=await apiFixture(),api=await routes(),commentId=await comment(f),noteId=await note(f);
    for(const method of ["postComment","deleteComment","postNote","editNote","deleteNote"] as const){
      const notes=method!=="postComment"&&method!=="deleteComment";
      for(const role of apiRoles){
        const denied=refusal(role,notes);if(!denied)continue;
        const input=request(f,role,method.startsWith("delete")?"DELETE":method==="editNote"?"PATCH":"POST","{"),body=vi.spyOn(input,"body","get");
        const response=await api[method](input,context(f,method==="deleteComment"?{commentId}:method==="editNote"||method==="deleteNote"?{noteId}:{}));
        expect(response.status,`${method}/${role}`).toBe(denied.status);expect(await response.json()).toEqual({ok:false,code:denied.code});
        expect(body).not.toHaveBeenCalled();body.mockRestore();
      }
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses cross-home IDs, malformed targets and removed homes without invalidation",async()=>{
    const f=await apiFixture(),api=await routes(),saved=await saveHome(f.actors.buyer.userId,f.searchId,{url:"https://example.com/second"});
    if(!saved.ok)throw new Error(saved.code);
    const otherComment=await addComment(f.actors.partner.userId,f.searchId,saved.homeId,"Other home comment"),otherNote=await addHouseholdNote(f.actors.partner.userId,f.searchId,saved.homeId,"Other home note");
    if(!otherComment.ok||!otherNote.ok)throw new Error("Expected other-home fixture");
    expect((await api.deleteComment(request(f,"buyer","DELETE"),context(f,{commentId:otherComment.commentId}))).status).toBe(404);
    expect((await api.editNote(request(f,"partner","PATCH",JSON.stringify({body:"Cannot change another home"})),context(f,{noteId:otherNote.noteId}))).status).toBe(404);
    expect((await api.deleteNote(request(f,"buyer","DELETE"),context(f,{noteId:otherNote.noteId}))).status).toBe(404);
    for(const homeId of ["invalid",crypto.randomUUID(),saved.homeId]){
      const searchId=homeId===saved.homeId?crypto.randomUUID():f.searchId;
      const input=request(f,"buyer","POST","{"),body=vi.spyOn(input,"body","get");
      expect((await api.postComment(input,context(f,{searchId,homeId}))).status).toBe(404);
      expect(body).not.toHaveBeenCalled();body.mockRestore();
    }
    await f.db.delete(homes).where(eq(homes.id,f.homeId));
    expect((await api.postNote(request(f,"buyer","POST",JSON.stringify({body:"Cannot restore a removed home"})),context(f))).status).toBe(404);
    expect((await f.db.select().from(comments).where(eq(comments.id,otherComment.commentId)))[0].deletedAt).toBeNull();
    expect((await f.db.select().from(householdNotes).where(eq(householdNotes.id,otherNote.noteId)))[0].body).toBe("Other home note");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["postComment","deleteComment","postNote","editNote","deleteNote"] as const)("rechecks an erasure fence appearing after %s admission before any write",async method=>{
    const f=await apiFixture(),api=await routes(),commentId=await comment(f),noteId=await note(f);
    const actual=admission.admitHomeDetail;
    vi.spyOn(admission,"admitHomeDetail").mockImplementationOnce(async(...args)=>{
      const result=await actual(...args);expect(result.ok).toBe(true);
      await f.db.update(searches).set({deletionRequestId:crypto.randomUUID()}).where(eq(searches.id,f.searchId));
      return result;
    });
    const response=await api[method](request(f,"partner",method.startsWith("delete")?"DELETE":method==="editNote"?"PATCH":"POST",method.startsWith("delete")?undefined:JSON.stringify({body:"FENCED_WRITE_CANARY"})),context(f,method==="deleteComment"?{commentId}:method==="editNote"||method==="deleteNote"?{noteId}:{}));
    expect(response.status).toBe(404);expect(await response.json()).toEqual({ok:false,code:"not_found"});
    expect(await f.db.select({body:comments.body,deletedAt:comments.deletedAt}).from(comments).where(eq(comments.homeId,f.homeId))).toEqual([{body:"Public comment",deletedAt:null}]);
    expect(await f.db.select({body:householdNotes.body}).from(householdNotes).where(eq(householdNotes.homeId,f.homeId))).toEqual([{body:"Private note"}]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses another partner's note while keeping buyer-only moderation and author-only editing",async()=>{
    const f=await apiFixture(),api=await routes(),noteId=await note(f);
    await f.db.insert(memberships).values({searchId:f.searchId,userId:f.actors.nonmember.userId,role:"partner"});
    for(const method of ["editNote","deleteNote"] as const){
      const response=await api[method](request(f,"nonmember",method==="editNote"?"PATCH":"DELETE",method==="editNote"?JSON.stringify({body:"Not my note"}):undefined),context(f,{noteId}));
      expect(response.status).toBe(403);expect(await response.json()).toEqual({ok:false,code:"forbidden"});
    }
    expect((await f.db.select().from(householdNotes).where(eq(householdNotes.id,noteId)))[0].body).toBe("Private note");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects every positive-length DELETE body while keeping comment and note records intact",async()=>{
    const f=await apiFixture(),api=await routes(),commentId=await comment(f),noteId=await note(f);
    for(const body of ["{}"," ","null"]){
      for(const method of ["deleteComment","deleteNote"] as const){
        const response=await api[method](request(f,"buyer","DELETE",body),context(f,method==="deleteComment"?{commentId}:{noteId}));
        expect(response.status).toBe(400);expect(await response.json()).toEqual({ok:false,code:"validation"});
      }
    }
    expect((await f.db.select().from(comments).where(eq(comments.id,commentId)))[0].deletedAt).toBeNull();
    expect(await f.db.select().from(householdNotes).where(eq(householdNotes.id,noteId))).toHaveLength(1);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("counts soft-deleted comments toward the existing rate and returns a safe retryable refusal",async()=>{
    const f=await apiFixture(),api=await routes();
    await f.db.insert(comments).values(Array.from({length:30},()=>({homeId:f.homeId,authorUserId:f.actors.family.userId,authorRole:"family",body:"Earlier comment",deletedAt:new Date()})));
    const response=await api.postComment(request(f,"family","POST",JSON.stringify({body:"RATE_REFUSED_CANARY"})),context(f));
    expect(response.status).toBe(429);expect(await response.json()).toEqual({ok:false,code:"comment_rate",field:"body"});
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await f.db.select().from(comments).where(and(eq(comments.homeId,f.homeId),isNull(comments.deletedAt)))).toHaveLength(0);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("preserves actual browser detail invalidation and keeps the existing quick vote list-only",async()=>{
    const f=await apiFixture(),actions=await import("../../app/s/[searchId]/homes/[homeId]/actions");
    testRequestHeaders.current.set("cookie",f.actors.partner.cookie);
    const form=new FormData();form.set("searchId",f.searchId);form.set("homeId",f.homeId);form.set("body","Browser private note");
    expect(await actions.postHouseholdNoteAction(null,form)).toEqual({ok:true});
    expect(vi.mocked(revalidatePath).mock.calls).toEqual(invalidations(f));
    vi.mocked(revalidatePath).mockClear();
    expect(await actions.quickVoteAction(f.searchId,f.homeId,"yes")).toEqual({ok:true});
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([[`/s/${f.searchId}`]]);
  });
});
