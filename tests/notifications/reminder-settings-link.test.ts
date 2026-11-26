import { and, eq } from 'drizzle-orm';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from '../../app/s/[searchId]/settings/page';
import { getDb } from '../../lib/db/client';
import { memberships } from '../../lib/db/schema';
import { createSearch } from '../../lib/searches/create-search';
import { resetApp } from '../helpers/db';
import { links } from '../helpers/html';
import { signIn } from '../helpers/session';
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
describe('docs/specs/notifications.md: settings reminder preference entry',()=>{
  let actor:{userId:string;email:string};let searchId:string;
  beforeEach(async()=>{const {mailer}=await resetApp();actor=await signIn('settings-owner@example.com',mailer);const result=await createSearch(actor.userId,'Current search');if(!result.ok)throw Error('fixture');searchId=result.searchId;});
  it.each(['buyer','partner','family','realtor'] as const)('links only the authorized current search for %s',async role=>{
    await getDb().update(memberships).set({role}).where(and(eq(memberships.searchId,searchId),eq(memberships.userId,actor.userId)));
    const html=renderToStaticMarkup(await SettingsPage({params:Promise.resolve({searchId})}));
    expect(links(html)).toContainEqual({name:'Email preferences',href:`/notifications?searchId=${searchId}`});
    expect(html).not.toContain('OTHER-MAILBOX-CANARY');
  });
  it('denies a removed membership before serializing preference scope',async()=>{
    await getDb().update(memberships).set({removedAt:new Date()}).where(eq(memberships.userId,actor.userId));
    await expect(SettingsPage({params:Promise.resolve({searchId})})).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
