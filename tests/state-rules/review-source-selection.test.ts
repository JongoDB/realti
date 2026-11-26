import * as React from "react";
import { isValidElement,type ReactElement,type ReactNode } from "react";
import { describe,expect,it,vi } from "vitest";
import { ReviewActionForm } from "../../app/admin/state-rules/review-forms";
import { Input } from "../../components/ui/input";
import { reviewCopy as c } from "../../lib/copy/state-rules";
vi.mock("react",async original=>({...await original<typeof React>()}));
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
type Source={sourceId:string;snapshotHash:string;paragraphCount:number};
const first:Source={sourceId:"public-first",snapshotHash:"a".repeat(64),paragraphCount:5};
const second:Source={sourceId:"public-second",snapshotHash:"b".repeat(64),paragraphCount:4};
function nodes(tree:ReactNode):ReactElement<Record<string,unknown>>[] {
 if(Array.isArray(tree))return tree.flatMap(nodes);
 if(!isValidElement<Record<string,unknown>>(tree))return [];
 return [tree,...nodes(tree.props.children as ReactNode)];
}
// Preserve the actual form's state and invoke its actual checkbox/range controls
// while replacing only React's render boundary and the remote Server Action.
function formSession(){
 const slots:unknown[]=[];
 return (sourceOptions:Source[])=>{
  let cursor=0;
  const spies=[
   vi.spyOn(React,"useState").mockImplementation(((initial:unknown)=>{
    const index=cursor++;if(!(index in slots))slots[index]=typeof initial==="function"?initial():initial;
    return [slots[index],(next:unknown)=>{slots[index]=typeof next==="function"?next(slots[index]):next;}];
   }) as typeof React.useState),
   vi.spyOn(React,"useActionState").mockImplementation((()=>[null,vi.fn(),false]) as unknown as typeof React.useActionState),
   vi.spyOn(React,"useRef").mockImplementation(()=>({current:null})),
   vi.spyOn(React,"useEffect").mockImplementation(()=>{}),
   vi.spyOn(React,"useId").mockReturnValue("source-proof"),
  ];
  try{return ReviewActionForm({operation:"draft",target:{},sourceOptions,label:c.draft,requestId:"fixed-request",ai:true});}
  finally{spies.forEach(spy=>spy.mockRestore());}
 };
}
function choose(tree:ReactNode,sourceId:string){
 const label=nodes(tree).find(node=>node.type==="label"&&React.Children.toArray(node.props.children as ReactNode).includes(sourceId));
 if(!label)throw new Error("source label missing");
 const input=nodes(label).find(node=>node.type==="input"&&node.props.type==="checkbox")!;
 (input.props.onChange as (event:{target:{checked:boolean}})=>void)({target:{checked:true}});
}
function range(tree:ReactNode,endpoint:"first"|"last",value:string){
 const label=nodes(tree).find(node=>node.props.children===(endpoint==="first"?c.firstParagraph:c.lastParagraph));
 if(!label)throw new Error("range label missing");
 const input=nodes(tree).find(node=>node.type===Input&&node.props.id===label.props.htmlFor)!;
 (input.props.onChange as (event:{target:{value:string}})=>void)({target:{value}});
}
function posted(tree:ReactNode){return JSON.parse(nodes(tree).find(node=>node.type==="input"&&node.props.name==="selections")!.props.value as string);}
describe("docs/specs/state-rules.md · RLT-38 source selection identity",()=>{
 it("keeps the selected snapshot and paragraph range when refreshed sources reorder or insert",()=>{
  const render=formSession();choose(render([first,second]),first.sourceId);
  range(render([first,second]),"first","2");range(render([first,second]),"last","3");
  const expected=[{sourceId:first.sourceId,snapshotHash:first.snapshotHash,firstParagraph:2,lastParagraph:3}];
  expect(posted(render([second,first]))).toEqual(expected);
  expect(posted(render([{sourceId:"new-public",snapshotHash:"c".repeat(64),paragraphCount:9},second,first]))).toEqual(expected);
 });
 it.each(["removed","replaced snapshot"])("unsets the posted selection when the chosen evidence is %s",change=>{
  const render=formSession();choose(render([first,second]),first.sourceId);
  const refreshed=change==="removed"?[second]:[{...first,snapshotHash:"d".repeat(64)},second];
  expect(posted(render(refreshed))).toEqual([]);
  expect(nodes(render(refreshed)).filter(node=>node.type==="input"&&node.props.type==="checkbox").every(node=>!node.props.checked)).toBe(true);
 });
});
