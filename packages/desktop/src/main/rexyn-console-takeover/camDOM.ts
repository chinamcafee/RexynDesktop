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
 // 窄页头会只显示头像，角色表单也可能分行排版。按标签与同一行的值核对，
 // 禁止把 APPID、消息数、昵称或聊天文字推断成账号。长编号始终保持字符串。
 const compact=s=>s.replace(/[\s\u200b\u200e\u200f\uFEFF]/g,"");
 const detail=location.pathname==="/cam/role/detail";
 const arn="qcs::cam::uin/"+account+":roleName/"+role;
 const fields=new Map();
 if(detail){
   if(new URL(location.href).searchParams.get("roleId")!==roleId)return stop("account_changed");
   for(const row of query(".app-cam-form__item,.tea-form__item")){
     const label=only(query(".app-cam-form__label,.tea-form__label",row).filter(e=>e.closest(".app-cam-form__item,.tea-form__item")===row));
     const key=compact(text(label)).replace(/[:：]$/,"").toLowerCase();
     if(!["rolearn","角色arn","角色id","角色名称"].includes(key))continue;
     const kind=key==="角色id"?"id":key==="角色名称"?"name":"arn";
     if(fields.has(kind))return stop("inventory_incomplete");
     const control=only(query(".app-cam-form__controls,.tea-form__controls",row));
     const value=control&&(only(query(".app-cam-form__text,.tea-form__text",control))||control);
     fields.set(kind,compact(text(value)));
   }
 }
 const avatar=only(query('.qc-header-nav .sdk-nav-v2-nav-user-info .sdk-nav-v2-nav-user-info-account-avatar'));
 const owner=query('header,[role=banner],[data-account-id],[data-uin],.qc-header-nav,.topnav-user,.tc-user-info,.app-cam-account,[class*=account-info],[class*=user-info],[role=menu]');
 // 账号菜单在窄屏可能挂到页头以外。只认唯一账号入口对应的厂商菜单和显式账号标签。
 if(avatar)owner.push(...query('.sdk-menus-dropdown__overlay,.sdk-nav-v2-user-info,.sdk-nav-v2-nav-user-info-account-popup').filter(e=>!e.closest('form,[role=dialog],table')));
 const ids=new Set();
 for(const e of owner){
   const s=text(e);
   for(const id of [e.dataset.accountId,e.dataset.uin,e.matches("header,[role=banner]")&&/^\d{5,32}$/.test(s)?s:null])if(id)ids.add(id);
   for(const m of s.matchAll(/(?:\bUIN\b|主账号\s*(?:ID|UIN)|账号\s*UIN)\s*[:：]?\s*(\d{5,32})(?!\d)/gi))ids.add(m[1]);
   if(e.matches('.qc-header-nav,.sdk-nav-v2-nav-user-info,[class*="sdk-nav-v2-user"],.sdk-menus-dropdown__overlay,.sdk-nav-v2-nav-user-info-account-popup,[role=menu],.tc-user-info,.topnav-user,[class*=account-info]')){
     for(const m of s.matchAll(/(?:^|\s)(?:主)?[账帐][户号]\s*ID\s*[:：]?\s*(\d{5,32})(?!\d)/gi))ids.add(m[1]);
   }
 }
 if(ids.size>1||ids.size&&!ids.has(account))return stop("account_changed");
 let roleVerified=false;
 if(detail){
   if(fields.size){
     const values={arn,id:roleId,name:role};
     for(const [key,value] of fields){
       if(!value||value==="-"||value==="加载中")return {waiting:"role_unverified"};
       if(value!==values[key])return stop("account_changed");
     }
     if(fields.size!==3)return {waiting:"role_unverified"};
     roleVerified=true;
   }else{
     // 旧版扁平角色详情没有独立字段。只接受唯一且完整的角色标识。
     const matches=txt.match(/qcs::cam::uin\/\d+:roleName\/[a-zA-Z0-9_.@+=,-]+/g)||[];
     if(matches.some(value=>value!==arn))return stop("account_changed");
     if(matches.length!==1)return {waiting:"role_unverified"};
     roleVerified=true;
   }
 }
 if(!roleVerified&&!ids.has(account)){
   if(op==="proof")return {waiting:"account_unverified"};
   // 紧凑模式的头像只支持真实悬停。主进程再次核实同一页面和坐标后仅发送移动事件。
   if(avatar&&!avatar.closest("form,a,[role=dialog]")&&goal(avatar)){
     const r=avatar.getBoundingClientRect();
     if(r.width>=8&&r.height>=8&&r.width<=180&&r.height<=100)
       return {waiting:"account_unverified",hover:{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}};
   }
   const menu=only(query('button[aria-label="账号信息"],button[aria-label="账户信息"],[data-role="account-menu"],.topnav-user,.tc-user-info')) ||
     only(query('header p,[role=banner] p,.tc-topbar p,.tea-topnav p').filter(e=>text(e)==="主账号"&&!e.closest("a,button,form")));
   if(!arg.probeOnly&&menu&&goal(menu)&&!globalThis.__rexynAccountShown){
     globalThis.__rexynAccountShown=true;
     menu.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));
     menu.dispatchEvent(new MouseEvent("mouseenter"));
   }
   return {waiting:"account_unverified"};
 }
 if(op==="proof")return ok(true);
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
 const pageCount=(scope)=>{const counts=[...scope.matchAll(/共\s*(\d+)\s*(?:项|条|个)/g)];return counts.length===1?Number(counts[0][1]):undefined};
 const paginated=()=>query('[aria-label="下一页"]:not([disabled]):not([aria-disabled=true]),.tea-pagination__next:not(.is-disabled):not([disabled]),.app-cam-pagination__next:not(.is-disabled):not([disabled]),.app-cam-pagination__nextbtn:not(.is-disabled):not([disabled]):not([aria-disabled=true])').length>0;
 const fullList=(count,scope=txt)=>{
   if(paginated())return false;
   const total=pageCount(scope);
   if(total!==undefined)return total===count;
   return count===0&&!/共\s*\d+/.test(scope)&&/暂无数据|暂无关联|暂无记录|无搜索结果|未找到相关|未关联任何|没有相关/.test(scope);
 };
 const rolePage=()=>roleVerified;
 const monaco=()=>query(".monaco-editor");
 const editor=()=>{
   const all=monaco();
   if(all.length===1)return only(Array.from(all[0].querySelectorAll('textarea.inputarea,textarea[aria-label*="Editor content"],textarea[aria-label*="编辑器"]')));
   if(all.length)return null;
   return only(query('textarea[aria-label*="Editor content"],textarea[aria-label="策略语法"],textarea[aria-label="策略内容"]'));
 };
 const needsModel=()=>monaco().length&&!arg.modelText;
 function json(){
   // Monaco 的可见行与 textarea 都可能只是片段，绝不把它们当成完整策略。
   const texts=monaco().length?[arg.modelText]:[editor()?.value,...query('pre,code').map(text)];
   for(const s of texts){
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
   const pages=query(".app-cam-pagination__state");
   if(paginated()||pages.length>1)return stop("inventory_incomplete");
   if(list.some(v=>!v)||!fullList(list.length,pages.length?text(pages[0]):txt))return {};
   return ok(list);
 }
 if(op==="search"){
   const input=only(query('input[placeholder*="搜索策略名"],input[type=search][aria-label*="策略名"]',expected==="dialog"?dlg||document.createElement("div"):document));
   if(!input)return {};
   return fill(input,name)?ok(true):stop("navigation_changed");
 }
 if(op==="policy"){
   const input=only(query('input[placeholder*="搜索策略名"],input[type=search][aria-label*="策略名"]'));
   if(!input||!(input.value===name||input.value===""&&exact(document,".tea-tag,[role=option][aria-selected=true]",name)))return {};
   const links=policyLinks(document), found=links.filter(a=>text(a)===name);
   if(!links.length&&fullList(0))return ok(null);
   const a=only(found),v=a&&item(a);
   if(!v||!fullList(links.length)||policyId&&v.id!==policyId)return {};
   return ok({...v,path:new URL(a.href).pathname});
 }
 // 只有无文字的受控详情页签能走图形通道，且不能在弹窗、表单或遮挡后点击。
 function graphic(label){
   const el=only(query('button[type="button"][role=radio],button[type="button"][role=tab]').filter(e=>!text(e)&&e.getAttribute("aria-label")===label));
   if(!el)return {};
   if(!location.pathname.startsWith("/cam/policy/detail/"+policyId+"&")&&location.pathname!=="/cam/policy/detail/"+policyId || !txt.includes(name) || dlg || el.closest("form,a,[role=dialog]") || el.form || !goal(el))return stop("navigation_changed");
   const box=el.getBoundingClientRect();
   if(box.width>240||box.height>90||box.width<8||box.height<8)return stop("navigation_changed");
   return {point:{x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}};
 }
 if(op==="syntax"){
   if(json()||monaco().length===1)return ok(true);
   const option=only(query('label,[role=radio],.app-cam-radio').filter(e=>/^(?:\{\s*\}\s*)?JSON$/i.test(text(e))));
   if(!option)return graphic("JSON");
   return arg.probeOnly?{}:click(option);
 }
 if(op==="doc"){
   if(needsModel())return {model:true};
   const match=txt.match(/版本\s*(\d+)\s*[（(]\s*当前\s*[）)]/);
   const raw=json();
   return match&&raw&&txt.includes(name)?ok({version:match[1],raw}):{};
 }
 if(op==="usage"){
   let el=exact(document,"[role=tab],a,button,li","策略用法")||exact(document,"span","策略用法");
   if(!el)return graphic("策略用法");
   return arg.probeOnly?{}:click(el);
 }
 if(op==="relations"){
   if(!txt.includes(name)||!txt.includes("策略用法"))return {};
   // 详情页可能同时显示策略摘要、版本历史和用法。只接受唯一用法区的记录。
   const headings=query('h1,h2,h3,h4,h5,h6,[role=heading]').filter(e=>text(e)==="作为权限策略使用");
   if(headings.length>1)return stop("inventory_incomplete");
   const marker=headings[0], label="作为权限策略使用";
   if(!marker&&txt.includes(label))return {};
   const scope=marker?txt.slice(txt.indexOf(label)+label.length):txt;
   const rows=tableRows(document).filter(r=>(!marker||marker.compareDocumentPosition(r)&Node.DOCUMENT_POSITION_FOLLOWING)&&!r.closest('[hidden]')&&!/^(?:暂无数据|暂无关联|无搜索结果|未关联任何|没有相关)$/.test(text(r)));
   const empty=scope.includes("此策略尚未用作任何用户或用户组或角色的权限策略");
   if(empty){
      if(rows.length||paginated()||/共\s*[1-9]|已关联\s*[1-9]|关联的用户组|已作为权限边界/.test(scope))return stop("inventory_incomplete");
   }else if(!fullList(rows.length,scope))return {};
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
   if(needsModel())return {model:true};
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

// 仅此固定、只读的表达式在编辑器所在页面读取唯一模型。调用端先后验证
// 同一受管页面、版本和文档摘要，不允许传入页面脚本或通过剪贴板获取内容。
export const readCamEditor = String.raw`(()=>{
 if(window.top!==window||document.visibilityState!=="visible"||
    location.origin!=="https://console.cloud.tencent.com"||
    !(location.pathname==="/cam/policy/createV2"||location.pathname.startsWith("/cam/policy/detail/")))return null;
 const editors=Array.from(document.querySelectorAll(".monaco-editor")).filter(e=>e.getClientRects().length&&e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&!e.closest("[inert],[aria-hidden=true]"));
 const service=window.monaco?.editor;
 if(editors.length!==1||!service)return null;
 const views=(service.getEditors?.()||[]).filter(e=>{const n=e.getDomNode?.();return n&&(n===editors[0]||n.contains(editors[0])||editors[0].contains(n))});
 const models=views.length?views.map(view=>view.getModel?.()):service.getModels?.();
 if(!Array.isArray(models)||models.length!==1||!models[0]||models[0].isDisposed?.())return null;
 const text=models[0].getValue?.();
 if(typeof text!=="string"||!text||text.length>24000)return null;
 try{const v=JSON.parse(text);return v?.version==="2.0"&&Array.isArray(v.statement)?text:null}catch{return null}
})()`;
