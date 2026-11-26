import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb } from '../../lib/db/client';
import { memberships } from '../../lib/db/schema';
import { elements } from '../helpers/html';
import { createSearch } from '../../lib/searches/create-search';
import { resetApp } from '../helpers/db';
import { signIn } from '../helpers/session';
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
describe('docs/specs/notifications.md: RLT-55 personal preference controls',()=>{
  it('starts both consents unchecked, explains once-daily misses, and offers no digest subscription',async()=>{
    const {ReminderPreferencesForm}=await import('../../app/notifications/reminder-preferences-form');
    const html=renderToStaticMarkup(createElement(ReminderPreferencesForm,{searchId:crypto.randomUUID(),reminders:false,copies:false,canCopy:true,remindersAllowed:true,stopAll:false}));
    expect(html).toContain('Email reminders for dated steps');
    expect(html).toContain('Copy me on other Plan reminders');
    expect(html).toContain('Get reminders 3 days before, 1 day before and on the due date. Emails run once a day and may arrive late or not arrive. Check your Plan for current dates.');
    expect(html).toContain('Confirming a date after the daily batch may miss that day');
    const inputs = [...html.matchAll(/<input\b[^>]*type="checkbox"[^>]*>/g)].map(match => match[0]);
    expect(inputs).toHaveLength(2); expect(inputs.every(input=>!input.includes('checked='))).toBe(true);
    expect(html).not.toContain('Weekly email digest'); expect(html).not.toContain('name="digest"');
  });
  it('never offers household copies to professionals and explains the global stop',async()=>{
    const {ReminderPreferencesForm}=await import('../../app/notifications/reminder-preferences-form');
    const html=renderToStaticMarkup(createElement(ReminderPreferencesForm,{searchId:crypto.randomUUID(),reminders:false,copies:false,canCopy:false,remindersAllowed:true,stopAll:true}));
    expect(html).not.toContain('Copy me on other Plan reminders');
    expect(html).toContain('Resume optional email before enabling reminders');
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*disabled/);
  });
  describe('selected search page',()=>{
    let actor:{userId:string;email:string};let searchId:string;
    beforeEach(async()=>{const {mailer}=await resetApp();actor=await signIn('ui-owner@example.com',mailer);const s=await createSearch(actor.userId,'SEARCH-SECRET');if(!s.ok)throw Error('fixture');searchId=s.searchId;});
    it.each(['buyer','partner','family','realtor'] as const)('renders the Plan reminders heading for a %s search member',async role=>{
      await getDb().update(memberships).set({role}).where(eq(memberships.userId,actor.userId));
      const {default:Page}=await import('../../app/notifications/page');
      const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({searchId})}));
      expect(elements(html,'h2').map(node=>node.text)).toContain('Plan reminders');
      expect(elements(html,'h2').map(node=>node.text)).not.toContain('Deal updates');
    });
    it('composes per-search controls alongside existing account stop-all without exposing a search name',async()=>{
      const {default:Page}=await import('../../app/notifications/page');
      const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({searchId})}));
      expect(html).toContain('Email reminders for dated steps'); expect(html).toContain('Stop all optional Realti email');
      expect(html).toContain('Email reminders are off. Check your Plan for dates.');
      expect(html).not.toContain('SEARCH-SECRET'); expect(html).not.toContain('Weekly email digest');
    });
  });
});
