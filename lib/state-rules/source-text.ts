import type {FetchEvidence} from "./source-types";
// Version 2: physical PDF pages are ordered and joined by exactly two LF
// characters. Page offsets are half-open UTF-16 character offsets in that text.
export const pdfPageSeparator="\n\n";
export function canonicalText(text:string){return text.replace(/\r\n/g,"\n").normalize("NFC");}
export function canonicalEvidence(e:FetchEvidence){
  const ordered=[...e.pages].sort((a,b)=>a.pageNumber-b.pageNumber);
  const complete=Number.isInteger(e.numPages)&&(e.numPages ?? 0)>0&&ordered.length===e.numPages&&ordered.every((page,index)=>page.pageNumber===index+1);
  if(!complete)return {text:canonicalText(e.text),pages:[] as Array<{page:number;start:number;end:number}>,normalizationVersion:1};
  let text="";const pages:Array<{page:number;start:number;end:number}>=[];
  for(const item of ordered){
    if(pages.length)text+=pdfPageSeparator;
    const start=text.length;text+=canonicalText(item.markdown);
    pages.push({page:item.pageNumber,start,end:text.length});
  }
  return {text,pages,normalizationVersion:2};
}
// Old reviewed pack imports store page numbers; ingested v2 evidence stores spans.
export function pageNumbers(map:unknown):number[]{
  if(!Array.isArray(map))return [];
  return map.map(p=>typeof p==="number"?p:p?.page).filter(p=>Number.isInteger(p)&&p>0);
}
