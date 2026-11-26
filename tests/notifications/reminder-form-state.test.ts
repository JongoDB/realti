import * as React from 'react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReminderPreferencesForm } from '../../app/notifications/reminder-preferences-form';
import { saveReminderPreferencesAction } from '../../app/notifications/actions';
vi.mock('react',async original=>({...await original<typeof React>()}));
vi.mock('../../app/notifications/actions',()=>({saveReminderPreferencesAction:vi.fn()}));
function nodes(tree:ReactNode):ReactElement<Record<string,unknown>>[]{
  if(Array.isArray(tree))return tree.flatMap(nodes);
  if(!isValidElement<Record<string,unknown>>(tree))return [];
  return [tree,...nodes(tree.props.children as ReactNode)];
}
function formSession(){
  const slots:unknown[]=[];let pending=false;let submit:(data:FormData)=>Promise<unknown>;
  const props={searchId:crypto.randomUUID(),reminders:false,copies:false,canCopy:true,remindersAllowed:true,stopAll:false};
  return {props, async submit(){return submit(new FormData());},render(){
    let cursor=0;const slot=(initial:unknown)=>{const i=cursor++;if(!(i in slots))slots[i]=initial;return i;};
    const spies=[
      vi.spyOn(React,'useState').mockImplementation(((initial:unknown)=>{const i=slot(initial);return [slots[i],(next:unknown)=>{slots[i]=next;}];}) as typeof React.useState),
      vi.spyOn(React,'useRef').mockImplementation(((initial:unknown)=>{const i=slot({current:initial});return slots[i];}) as typeof React.useRef),
      vi.spyOn(React,'useEffect').mockImplementation(()=>{}),
      vi.spyOn(React,'useActionState').mockImplementation(((action:(prev:unknown,data:FormData)=>Promise<unknown>,initial:unknown)=>{const i=slot(initial);submit=async data=>{pending=true;try{slots[i]=await action(slots[i],data);return slots[i];}finally{pending=false;}};return [slots[i],()=>{},pending];}) as typeof React.useActionState),
    ];try{return ReminderPreferencesForm(props);}finally{spies.forEach(spy=>spy.mockRestore());}
  }};
}
function change(tree:ReactNode,name:string,checked:boolean){
  const control=nodes(tree).find(n=>n.props.name===name);if(!control)throw Error('missing control');
  (control.props.onChange as (e:{target:{checked:boolean}})=>void)({target:{checked}});
}
describe('docs/specs/notifications.md: reminder form recovery',()=>{
  it('keeps both attempted choices on a refused save and announces an error',async()=>{
    vi.mocked(saveReminderPreferencesAction).mockResolvedValueOnce({ok:false,code:'not_found'});
    const f=formSession();change(f.render(),'reminders',true);change(f.render(),'copies',true);f.render();
    expect(await f.submit()).toEqual({ok:false});
    const tree=nodes(f.render());expect(tree.find(n=>n.props.name==='reminders')?.props.checked).toBe(true);
    expect(tree.find(n=>n.props.name==='copies')?.props.checked).toBe(true);expect(tree.find(n=>n.props.role==='alert')).toBeDefined();
    expect(saveReminderPreferencesAction).toHaveBeenCalledWith(f.props.searchId,{reminders:true,copies:true});
    change(f.render(),'reminders',false);expect(nodes(f.render()).find(n=>n.props.name==='copies')?.props.checked).toBe(false);
  });
  it('retains choices and shows a recoverable error when the action transport rejects',async()=>{
    vi.mocked(saveReminderPreferencesAction).mockRejectedValueOnce(new Error('synthetic client transport failure'));
    const f=formSession();change(f.render(),'reminders',true);f.render();
    expect(await f.submit()).toEqual({ok:false});
    expect(nodes(f.render()).find(n=>n.props.name==='reminders')?.props.checked).toBe(true);
    expect(nodes(f.render()).find(n=>n.props.role==='alert')).toBeDefined();
  });
  it('keeps one initially empty status region mounted and clears the same confirmation during every repeat save',async()=>{
    const f=formSession();
    const region=()=>nodes(f.render()).find(n=>n.props.role==='status');
    expect(region()).toBeDefined();expect(region()?.props.children??'').toBe('');
    for(let attempt=0;attempt<2;attempt++){
      let resolve!:(value:{ok:true})=>void;
      vi.mocked(saveReminderPreferencesAction).mockReturnValueOnce(new Promise(yes=>{resolve=yes;}));
      f.render();const submit=f.submit();
      expect(region()).toBeDefined();expect(region()?.props.children??'').toBe('');
      resolve({ok:true});await submit;
      expect(region()?.props.children).toBe('Reminder preferences saved.');
    }
  });

});
