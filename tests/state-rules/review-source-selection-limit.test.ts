import * as React from "react";
import { isValidElement,type ReactElement,type ReactNode } from "react";
import { describe,expect,it,vi } from "vitest";
import { ReviewActionForm } from "../../app/admin/state-rules/review-forms";
import { reviewCopy as c } from "../../lib/copy/state-rules";
vi.mock("react",async original=>({...await original<typeof React>()}));
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));
type Source={sourceId:string;snapshotHash:string;paragraphCount:number};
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
function posted(tree:ReactNode){return JSON.parse(nodes(tree).find(node=>node.type==="input"&&node.props.name==="selections")!.props.value as string);}
describe("docs/specs/state-rules.md · RLT-38 twenty selected snapshots maximum",()=>{
 it("caps selected snapshots at twenty and keeps deselection available",()=>{
  const sources=Array.from({length:21},(_,index)=>({sourceId:`public-${index}`,snapshotHash:'a'.repeat(64),paragraphCount:3}));
  const render=formSession();
  for(const source of sources.slice(0,20))choose(render(sources),source.sourceId);
  const tree=render(sources);
  const checkboxes=nodes(tree).filter(node=>node.type==='input'&&node.props.type==='checkbox');
  expect(posted(tree)).toHaveLength(20);expect(checkboxes[20].props.disabled).toBe(true);expect(checkboxes[0].props.disabled).toBe(false);
  choose(tree,sources[20].sourceId);expect(posted(render(sources))).toHaveLength(20);
  (checkboxes[0].props.onChange as (event:{target:{checked:boolean}})=>void)({target:{checked:false}});
  choose(render(sources),sources[20].sourceId);
  expect(posted(render(sources))).toHaveLength(20);expect(posted(render(sources))).toContainEqual({sourceId:sources[20].sourceId,snapshotHash:sources[20].snapshotHash,firstParagraph:1,lastParagraph:3});
 });
});
