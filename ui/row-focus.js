// Rows move and actions can appear or disappear between state snapshots.
const focusKeys=new WeakMap();
export function focusTarget(control,...identity){
 focusKeys.set(control,JSON.stringify(identity));
 return control;
}
export function replaceRows(list,rows){
 const active=document.activeElement,key=focusKeys.get(active);
 const restore=key&&list.contains(active);
 list.replaceChildren(...rows);
 if(!restore||document.activeElement!==document.body||document.querySelector('dialog[open]'))return;
 const matches=[...list.querySelectorAll('button,input')].filter(el=>focusKeys.get(el)===key);
 if(matches.length===1&&!matches[0].disabled&&matches[0].checkVisibility({visibilityProperty:true}))matches[0].focus({preventScroll:true});
}
