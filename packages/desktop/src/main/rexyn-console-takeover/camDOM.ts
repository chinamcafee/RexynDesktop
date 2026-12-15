// Executed in an isolated world. No storage, cookies, network calls, file
// access or model-supplied code. The bridge only sees typed evidence.
export const camDOM = String.raw`(arg=>{
 const {op,account,role,roleId,name,href,expected,policyId,until}=arg;
 const stop=error=>({error}),ok=value=>({value});
 if(location.href!==href||window.top!==window||document.visibilityState!=="visible"||Date.now()>=until)return stop("navigation_changed");
 const visible=e=>!!e&&!!e.getClientRects().length&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&!e.closest('[inert],[aria-hidden=true]');
 const query=(s,root=document)=>Array.from(root.querySelectorAll(s)).filter(visible);
 const text=e=>(e?.innerText||"").trim();
 const only=a=>a.length===1?a[0]:null;
 const exact=(root,selector,word)=>only(query(selector,root).filter(e=>text(e)===word));
 const goal=e=>{
   if(!visible(e)||e.disabled||e.closest('[aria-disabled=true]'))return false;
   e.scrollIntoView({block:"nearest"});
   const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
   return r.width>=1&&r.height>=1&&e.contains(document.elementFromPoint(x,y));
 };
 function click(e){
    if(!goal(e)||Date.now()>=until||location.href!==href)return stop("navigation_changed");
    e.click();return ok(true);
 }
 function fill(e,value){
   if(!goal(e)||e.tagName!=="INPUT"||!["text","search"].includes(e.type))return false;
   e.focus();
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,value);
   e.dispatchEvent(new Event("input",{bubbles:true}));
   e.dispatchEvent(new Event("change",{bubbles:true}));
   return e.value===value&&document.activeElement===e;
 }
 const txt=(document.body?.innerText||"").slice(0,200000);
 if(query('input[type=password], input[autocomplete=one-time-code], iframe[src*="captcha"],[data-mfa-challenge]').length||/请扫码登录|登录验证|请输入验证码|完成安全验证|二次身份验证|微信扫码验证/.test(txt))return stop("login_required");
 if(!txt.trim()||query('[aria-busy=true],.app-cam-loading,.tea-loading').length)return {};
 const owner=query('header,header *,nav [aria-label],[role=banner],[role=banner] *,[data-account-id],.topnav-user,.tc-user-info,.app-cam-account,[class*=account-info],[class*=user-info]');
 const ids=owner.flatMap(e=>[e.dataset.accountId,...(text(e).match(/(?:^|\D)\d{5,32}(?!\d)/g)||[]).map(x=>x.trim().replace(/^\D/,""))]).filter(Boolean);
 const arn="qcs::cam::uin/"+account+":roleName/"+role;
 const arnMatches=(txt.match(/qcs::cam::uin\/\d+:roleName\/[a-zA-Z0-9_.@+=,-]+/g)||[]);
 if(ids.length&&!ids.includes(account)||arnMatches.length&&!arnMatches.includes(arn))return stop("account_changed");
 if(!ids.includes(account)&&!arnMatches.includes(arn))return {};
 const buttons="button,[role=button],a:not([href]),a[href^='javascript:']";
 const dlg=only(query('.app-cam-dialog,.tea-dialog,[role=dialog]').filter(d=>!d.parentElement.closest('.app-cam-dialog,.tea-dialog,[role=dialog]')));
 const tableRows=root=>query("tr,[role=row]",root).filter(e=>query("td,[role=cell]",e).length);
 const tagged=(root,label)=>only(tableRows(root).filter(e=>query('a,p,td,span,[role=cell]',e).some(cell=>text(cell)===label)));
 const policyLinks=root=>query('a[href*="/cam/policy/detail/"]',root);
 function item(a){
   const path=new URL(a.href);
   const m=/^\/cam\/policy\/detail\/(\d+)(?:&([^&]+)(?:&.*)?)?$/.exec(path.pathname);
   if(path.origin!==location.origin||!m||!text(a)||m[2]&&decodeURIComponent(m[2])!==text(a))return null;
   return {id:m[1],name:text(a)};
 }
 const pageCount=()=>{const counts=[...txt.matchAll(/共\s*(\d+)\s*(?:项|条|个)/g)];return counts.length===1?Number(counts[0][1]):undefined};
 const fullList=count=>!query('[aria-label="下一页"]:not([disabled]):not([aria-disabled=true]),.tea-pagination__next:not(.is-disabled):not([disabled]),.app-cam-pagination__next:not(.is-disabled):not([disabled])').length &&
    (pageCount()===count||count===0&&/暂无数据|暂无关联|暂无记录|无搜索结果|未找到相关|未关联任何|没有相关/.test(txt));
 const rolePage=()=>location.pathname==="/cam/role/detail"&&new URL(location).searchParams.get("roleId")===roleId&&arnMatches.includes(arn);
 const editor=()=>only(query('textarea[aria-label*="Editor content"],textarea[aria-label="策略语法"],textarea[aria-label="策略内容"]'));
 function json(){
   for(const s of [editor()?.value,...query('.monaco-editor .view-lines, pre,code').map(text)]){
     if(!s||s.length>24000)continue;
     try{
       const v=JSON.parse(s.replaceAll("\u00a0"," "));
       if(v&&v.version==="2.0"&&Array.isArray(v.statement))return v
     }catch{}
   }
 }
 const button=(w,r=document)=>exact(r,buttons,w);
 const clickOption=(pattern)=>click(only(query('label,[role=radio],.app-cam-radio').filter(e=>pattern.test(text(e)))));
 if(op==="loaded")return ok(true);
 if(op==="role"){
   const a=only(query('a[href*="/cam/role/detail"]').filter(a=>text(a)===role));
   if(!a)return {};
   const u=new URL(a.href),id=u.searchParams.get("roleId");
   if(u.origin!==location.origin||u.pathname!=="/cam/role/detail"||!/^[1-9]\d+$/.test(id||"")||roleId&&roleId!==id)return stop("account_changed");
   return ok(id);
 }
 if(op==="bindings"){
   if(!rolePage()||dlg)return {};
   const list=policyLinks(document).map(item);
   if(list.some(v=>!v)||!fullList(list.length))return {};
   return ok(list);
 }
 if(op==="search"){
   const input=only(query('input[placeholder*="搜索策略名"]',expected==="dialog"?dlg||document.createElement("div"):document));
   if(!input)return {};
   return fill(input,name)?ok(true):stop("navigation_changed");
 }
 if(op==="policy"){
   const input=only(query('input[placeholder*="搜索策略名"]'));
   if(!input||input.value!==name)return {};
   const links=policyLinks(document), found=links.filter(a=>text(a)===name);
   if(!links.length&&fullList(0))return ok(null);
   const a=only(found),v=a&&item(a);
   if(!v||!fullList(links.length)||policyId&&v.id!==policyId)return {};
   return ok({...v,path:new URL(a.href).pathname});
 }
 if(op==="syntax"){
   if(json())return ok(true);
   const option=only(query('label,[role=radio],.app-cam-radio').filter(e=>/^(?:\{\s*\}\s*)?JSON$/i.test(text(e))));
   return option?click(option):{};
 }
 if(op==="doc"){
   const match=txt.match(/版本\s*(\d+)\s*[（(]\s*当前\s*[）)]/);
   const raw=json();
   return match&&raw&&txt.includes(name)?ok({version:match[1],raw}):{};
 }
 if(op==="usage"){
   let el=exact(document,"[role=tab],a,button,li","策略用法")||exact(document,"span","策略用法");
   return el?click(el):{};
 }
 if(op==="relations"){
   if(!txt.includes(name)||!txt.includes("策略用法"))return {};
   const rows=tableRows(document).filter(r=>!r.closest('[hidden]')&&!/暂无数据|暂无关联|无搜索结果|未关联任何|没有相关/.test(text(r)));
   if(!fullList(rows.length))return {};
   for(const row of rows){
      const a=only(query('a[href*="/cam/role/detail"]',row));
      if(!a||text(a)!==role||new URL(a.href).origin!==location.origin||new URL(a.href).searchParams.get("roleId")!==roleId)return stop("inventory_incomplete");
   }
   return ok(rows.map(()=>roleId));
 }
 if(op==="blank"){
   if(!txt.includes("空白模板"))return {};
   return clickOption(/^空白模板(?:\s|$)/);
 }
 if(op==="next")return click(button("下一步"));
 if(op==="draft"){
   const input=only(query('input[placeholder*="请输入策略名"]'));
   if(!input||!editor())return {};
   if(!fill(input,name))return stop("editor_unverified");
   const e=editor();e.focus();return document.activeElement===e?ok(true):stop("editor_unverified");
 }
 if(op==="draftCheck"||op==="create"){
   const v=json(),input=only(query('input[placeholder*="请输入策略名"]'));
   if(input?.value!==name||!v||query(".squiggly-error,.squiggly-warning,[aria-invalid=true]").length)return {};
   if(op==="draftCheck")return ok(v);
   if(JSON.stringify(v)!==expected)return stop("editor_unverified");
   return click(button("完成"));
 }
 if(op==="authorize")return rolePage()&&!dlg?click(button("授权")):stop("account_changed");
 if(op==="select"){
   if(!dlg)return {};
   const row=tagged(dlg,name);
   if(!row||!query('input[placeholder*="搜索策略名"]',dlg).some(e=>e.value===name))return {};
   const box=row.querySelector("input[type=checkbox]");
   if(!box||box.checked||dlg.querySelectorAll("input[type=checkbox]:checked").length)return stop("inventory_incomplete");
   return click(box.closest("label")||box);
 }
 if(op==="detachDraft"||op==="deleteDraft"){
   if(op==="detachDraft"&&!rolePage())return stop("account_changed");
   const row=tagged(document,name);
   if(!row||dlg||!policyLinks(row).some(a=>item(a)?.id===policyId))return {};
   return click(op==="deleteDraft"?button("删除",row):button("解除",row)||button("解除关联",row));
 }
 if(op==="confirmCheck"||op==="confirm"){
   if(!dlg||!txt.includes(name)||!text(dlg).includes(name))return {};
   if(expected==="attach"){
     const checks=Array.from(dlg.querySelectorAll("tbody input[type=checkbox]:checked"));
     if(!rolePage()||checks.length!==1||!checks[0].closest("tr")?.innerText.includes(name))return stop("account_changed");
   }else if(expected==="detach"){
     if(!rolePage()||!/解除|解绑|移除/.test(text(dlg)))return stop("account_changed");
   }else if(expected!=="delete"||!text(dlg).includes("删除"))return stop("navigation_changed");
   const confirm=button("确定",dlg)||button("确认",dlg);
   if(!confirm)return {};
   return op==="confirmCheck"?ok(true):click(confirm);
 }
 return stop("navigation_changed");
})`;
