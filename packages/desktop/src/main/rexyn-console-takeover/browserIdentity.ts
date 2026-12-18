import { createHash } from "node:crypto";
import { consoleWindowFocused } from "../consoleSurface.js";
import { webContents, type WebContents, type BrowserWindow } from "electron";
import type { BrowserGuestManager } from "../browserView/browserGuestManager.js";
import { consoleLocation } from "../consoleWorkflows.js";
import { identityRules } from "./vendors/registry.js";
export type IdentityState = {
  page:
    | "ready"
    | "page_loading"
    | "permission_denied"
    | "navigation_changed"
    | "tab_inactive"
    | "panel_unavailable"
    | "control_held"
    | "unsupported";
  login: "unknown" | "login_required" | "authenticated";
  account: "unknown" | "verified" | "account_unverified" | "account_changed";
  operator: "unknown" | "verified" | "operator_unverified" | "operator_changed";
};
type Evidence = IdentityState & {
  actor?: string;
  menu?: { x: number; y: number; drawer?: boolean };
  drawerOpen?: boolean;
  /** 页面上的图形/滑块/短信安全验证（非登录页）。 */
  challenge?: boolean;
};
export type DrawerBinding = { key: string; actor: string };
export const emptyState = (page: IdentityState["page"]): IdentityState => ({
  page,
  login: "unknown",
  account: "unknown",
  operator: "unknown",
});

// 只读探针没有事件、滚动、导航或存储接口。只从账号区读取具名字段，角色正文和昵称不能证明登录人。
// 它也在实际输入的同一隔离脚本内执行，避免检查和填写之间换号。
const observe = String.raw`(({rule,href,account,until,binding})=>{
 const state={page:"ready",login:"unknown",account:"unknown",operator:"unknown"};
 const stop=page=>({...state,page});
 if(window!==window.top||location.href!==href||Date.now()>=until)return stop("navigation_changed");
 if(document.visibilityState!=="visible")return stop("tab_inactive");
 if(!document.body||document.readyState==="loading")return stop("page_loading");
 const visible=e=>e.getClientRects().length>0&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&!e.closest('[inert],[aria-hidden=true],[hidden]');
 const find=s=>Array.from(document.querySelectorAll(s)).filter(visible);
 const text=e=>String(e.innerText||"").trim().slice(0,4096).replace(/[\u200b\u200e\u200f\uFEFF]/g,"");
 const test=(s,value)=>new RegExp(s,"i").test(value);
 const notices=find('form,[role=dialog],[role=alert],[data-login],[role=status],main h1,main h2,body>h1,body>h2').filter(e=>!e.closest("code,pre,table,[role=grid]"));
 // 登录页/密码表单仍是 login_required；控制台内弹出的图形码、滑块或短信二次
 // 验证单独标记为 challenge，交给会话代理（Browser Use/Computer Use）处理，
 // 不能混成“请用户重新登录”。
 const challenge=find('input[autocomplete=one-time-code],iframe[src*="captcha"],[data-mfa-challenge]').length>0||
    notices.some(e=>test((rule.verify||rule.challenge||"")+"|verification code|multi.factor authentication",text(e)));
 const loginMarkers=find('input[type=password]').length>0||notices.some(e=>test("sign in to continue",text(e)));
 if(loginMarkers)return {...state,login:"login_required"};
 if(challenge)return {...state,challenge:true};
 if(find('[aria-busy=true],progress:not([value]),[data-loading=true]'+(rule.busy?","+rule.busy:"")).length)state.page="page_loading";
 if(notices.some(e=>test(rule.denied+"|access denied|permission denied|not authorized",text(e))))state.page="permission_denied";

 const allowed=e=>!e.closest("main,article,section[role=region],table,[role=grid],form,pre,code,footer,[contenteditable=true],[role=dialog]");
 const roots=find('header,[role=banner],[data-role=account-menu],[aria-label="账号信息"],[aria-label="账户信息"],'+rule.areas).filter(allowed);
 const inRoot=e=>roots.some(root=>root===e||root.contains(e));
 const unique=items=>items.length===1?items[0]:null;
 const semantic=find('button[aria-label],[role=button][aria-label],[aria-haspopup=menu],[data-role=account-menu],header p,[role=banner] p')
   .filter(e=>allowed(e)&&inRoot(e)&&/^(?:账号信息|账户信息|账号菜单|我的账号|个人信息|当前账号|主账号|account(?: menu| information)?|profile)$/i.test(e.getAttribute("aria-label")||text(e)));
 const drawer=rule.drawer&&innerWidth<=rule.drawer.width?rule.drawer:null;
 const candidates=drawer?find(drawer.toggle).filter(e=>allowed(e)&&inRoot(e)):[];
 if(candidates.length>1)return {...state,account:"account_unverified",operator:"operator_unverified"};
 const avatar=unique(candidates);
 const trigger=avatar||unique(semantic)||(!semantic.length&&unique(find(rule.menu).filter(e=>allowed(e)&&inRoot(e))));
 if(trigger){
   const link=trigger.getAttribute("aria-controls");
   const menu=link&&document.getElementById(link);
   if(menu&&visible(menu)&&allowed(menu))roots.push(menu);
   if(rule.portal&&!avatar)roots.push(...find(rule.portal).filter(allowed));
 }
 // 相邻内联标签的 innerText 可能没有分隔。仅在可见的账号区拼接有边界的字段。
 const labeledText=el=>{
   const parts=[];
   const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
   for(let n=walker.nextNode();n;n=walker.nextNode()){
     const p=n.parentElement;
     if(!p||!allowed(p)||!visible(p)||p.closest("script,style,template,[role=alert],textarea"))continue;
     const value=n.nodeValue?.trim().replace(/[\u200b\u200e\u200f\uFEFF]/g,"");
     if(!value)continue;
     // 不把被标签切断的长编号当作一个较短的标识。
     const i=parts.length-1;
     if(i>=0&&/\d$/.test(parts[i])&&/^\d/.test(value))parts[i]+=value;
     else parts.push(value);
     if(parts.length>320)return "";
   }
   const value=parts.join(" ");
   return value.length>4096?"":value;
 };
 const owners=new Set(),actors=new Set();
 const identifier=new RegExp("^(?:"+rule.identifier+")$");
 const add=(set,id)=>{if(identifier.test(id||""))set.add(id)};
 const scan=(value,labels,set)=>{
  const pattern=new RegExp("(?:^|[\\s|·,，(（])(?:"+labels+")\\s*[:：]?\\s*("+rule.identifier+")(?![.\\w*-])","gi");
  for(const m of value.matchAll(pattern))add(set,m[1]);
 };
 let root=false,member=false;
 for(const el of new Set(roots)){
   const value=labeledText(el);
   const fields=[el,...Array.from(el.querySelectorAll('[data-account-type],'+[...rule.tenantAttrs,...rule.actorAttrs].map(a=>"["+a+"]").join(","))).filter(e=>visible(e)&&allowed(e))];
   for(const n of fields){
     for(const attr of rule.tenantAttrs)add(owners,n.getAttribute(attr));
     for(const attr of rule.actorAttrs)add(actors,n.getAttribute(attr));
     if(n.getAttribute("data-account-type")==="root")root=true;
     if(["member","subuser","role"].includes(n.getAttribute("data-account-type")))member=true;
   }
   // 窄屏外层只有头像和昵称。只能从专用抽屉读取文字身份，独立结构化冲突仍须拦截。
   if(avatar)continue;
   scan(value,rule.tenantLabels,owners);
   scan(value,rule.actorLabels,actors);
   // “主账号 ID”是归属字段，只有独立的主账号标志才能说明操作者是主账号本人。
   root ||= test("(?:^|\\s)(?:"+rule.rootBadge+")(?=\\s|$)",value);
   member ||= test(rule.memberBadge,value);
 }
 // 窄屏抽屉挂载在页面根部。独立解析带标签的编号，不能扫描昵称、菜单正文或角色详情。
 const panels=avatar?find(drawer.panel).filter(allowed):[];
 const panel=unique(panels);
 if(panels.length>1)return stop("navigation_changed");
 if(panel){
   state.drawerOpen=true;
   const within=s=>Array.from(panel.querySelectorAll(s)).filter(e=>allowed(e)&&visible(e));
   const badge=unique(within(drawer.badge));
   const kind=badge&&text(badge);
   const values=within(drawer.field).map(e=>labeledText(e).replace(/\s/g,""));
   const field=label=>{
     const lines=values.filter(v=>v.startsWith(label+":")||v.startsWith(label+"："));
     const v=lines.length===1&&lines[0].slice(label.length+1);
     return v&&identifier.test(v)?v:"";
   };
   const owner=field(kind==="主账号"?"账号ID":"主账号ID");
   const actor=kind==="主账号"?owner:kind==="子用户"?field("子用户ID"):"";
   if(owner&&account&&owner!==account)return {...state,account:"account_changed"};
   if(!owner||!actor)return {...state,account:owner?"verified":"account_unverified",operator:"operator_unverified"};
   add(owners,owner);add(actors,actor);member=kind!=="主账号";root=!member;
 }
 // 收起后只接受本次前台取证在同一隔离文档、同一未变化头像上留下的短期标记。
 if(avatar&&!panel&&binding&&globalThis.__rexynDrawer?.(binding.key,avatar)){
   add(owners,account);add(actors,binding.actor);
 }
 // 登录、账号归属和有效操作人分别报告。退出入口只说明会话状态，不能为操作者签名。
 const signedIn=find('button,[role=menuitem],[role=button],a').some(e=>inRoot(e)&&allowed(e)&&/^(退出登录|退出登录状态|退出账号|安全退出|sign out|log out)$/i.test(text(e)));
 const owner=owners.size===1?[...owners][0]:undefined;
 const ambiguousRoot=root&&!member&&owner&&actors.size&&!actors.has(owner);
 if(root&&!member&&owner&&!ambiguousRoot)actors.add(owner);
 const actor=actors.size===1&&!ambiguousRoot?[...actors][0]:undefined;
 if(signedIn||(actor&&owner))state.login="authenticated";
 state.account=owners.size>1||owner&&account&&owner!==account?"account_changed":owner&&account?"verified":"account_unverified";
 state.operator=actors.size>1||ambiguousRoot?"operator_changed":actor?"verified":"operator_unverified";
 if(state.account==="account_changed"||state.operator==="operator_changed")return state;
 if(owner&&actor)return {...state,actor};
 if(trigger&&!trigger.closest("a,form,[aria-disabled=true]")&&!trigger.disabled){
   let r=trigger.getBoundingClientRect();
   if(trigger.tagName==="P"&&r.width>220){
     const words=document.createRange();words.selectNodeContents(trigger);
     r=words.getBoundingClientRect();
   }
   const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
   if(x>0&&y>0&&r.width>=8&&r.width<=220&&r.height>=8&&r.height<=110&&trigger.contains(document.elementFromPoint(x,y)))
     return {...state,menu:{x,y,drawer:!!avatar}};
 }
 if(!document.body.innerText.trim()&&!roots.length)return stop("page_loading");
 return state;
})`;

export function sessionLocation(vendor: string, href: string) {
  const rule = identityRules(vendor);
  if (!rule) return "unsupported";
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.href !== href)
      return "other";
    if (rule.login.includes(url.origin + url.pathname)) return "login";
    if (!rule.origins.includes(url.origin)) return "other";
    return consoleLocation(url.origin + "/", href);
  } catch {
    return "other";
  }
}
// 登录中途可能恰好领取票据。匹配、前台执行和返回观察须把同一中转页交还本人。
// 票据仍绑定登录入口；厂商登记只增加同源的等待页面，不增加可执行站点。
export function ticketLocation(start: string, href: string, login?: string, vendor?: string) {
  const location = consoleLocation(start, href, login);
  if (
    location === "other" &&
    vendor &&
    login &&
    identityRules(vendor)?.login.includes(login) &&
    sessionLocation(vendor, href) === "login" &&
    new URL(login).origin === new URL(href).origin
  )
    return "login";
  return location;
}

function probeCode(vendor: string, href: string, account: string, binding?: DrawerBinding) {
  const rule = identityRules(vendor);
  if (!rule || sessionLocation(vendor, href) !== "same") throw new Error("navigation_changed");
  return (
    observe + "(" + JSON.stringify({ rule, href, account, binding, until: Date.now() + 2400 }) + ")"
  );
}

export async function browserEvidence(
  guest: WebContents,
  vendor: string,
  account: string,
  valid: () => boolean,
  binding?: DrawerBinding,
): Promise<Evidence> {
  if (!valid() || guest.isDestroyed()) return emptyState("panel_unavailable");
  const url = guest.getURL();
  const where = sessionLocation(vendor, url);
  if (where === "unsupported") return emptyState("unsupported");
  if (where === "login") return { ...emptyState("ready"), login: "login_required" };
  if (guest.isLoadingMainFrame() || url === "about:blank") return emptyState("page_loading");
  if (where !== "same") return emptyState("navigation_changed");
  let changed = false;
  const invalidate = () => {
    changed = true;
  };
  guest.on("did-start-navigation", invalidate);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // loadURL resolves before the new WebView document has necessarily painted.
    // Only recheck visibility on the exact same active document. No input is
    // retried, even if an earlier operation may already have been submitted.
    const until = Date.now() + 1600;
    const firstPaint = Date.now() + 400;
    const current = () =>
      valid() &&
      !changed &&
      !guest.isDestroyed() &&
      guest.getURL() === url &&
      !guest.isLoadingMainFrame();
    while (current() && Date.now() < until) {
      const state = await Promise.race([
        guest.executeJavaScriptInIsolatedWorld(1801, [
          { code: probeCode(vendor, url, account, binding) },
        ]) as Promise<Evidence>,
        new Promise<Evidence>((resolve) => {
          timer = setTimeout(
            () => resolve(emptyState("page_loading")),
            Math.max(0, until - Date.now()),
          );
        }),
      ]);
      clearTimeout(timer);
      if (!current()) return emptyState("navigation_changed");
      if (state.page !== "tab_inactive" || Date.now() >= firstPaint) return state;
      await new Promise((resolve) => setTimeout(resolve, 65));
    }
    return emptyState(current() ? "page_loading" : "navigation_changed");
  } catch {
    return emptyState("page_loading");
  } finally {
    clearTimeout(timer);
    if (!guest.isDestroyed()) guest.off("did-start-navigation", invalidate);
  }
}

export function evidenceIssue(e: Evidence): string {
  if (e.login === "login_required") return e.login;
  if (e.challenge) return "verification_required";
  if (e.account === "account_changed") return e.account;
  if (e.operator === "operator_changed") return e.operator;
  if (e.page !== "ready") return e.page;
  if (e.account !== "verified") return e.account;
  if (e.operator !== "verified" || !e.actor) return "operator_unverified";
  return "";
}
export const SESSION_OPERATOR_ACTOR = "rexyn-session";
export function operatorDigest(id: string, vendor: string, account: string, actor: string) {
  return createHash("sha256")
    .update(JSON.stringify([id, vendor, account, actor]))
    .digest("hex");
}
// 重新读取账号和操作者，检查通过才执行这一次受管网页动作。页面无权提供脚本。
export function guardedAction(
  vendor: string,
  url: string,
  account: string,
  actor: string,
  code: string,
  binding?: DrawerBinding,
  relaxed = false,
) {
  const current = probeCode(vendor, url, account, binding);
  // 登录和页面冲突始终拦截；只有账号/操作人“读不到”时允许会话级降级。
  // 明确读出不同账号或不同操作人仍由 probeCode 标记为 changed 并拒绝。
  const check = relaxed
    ? "if(s.account==='account_changed')return {error:'account_changed'};if(s.operator==='operator_changed')return {error:'operator_changed'};"
    : "if(s.account!=='verified')return {error:s.account};if(s.operator!=='verified')return {error:s.operator};if(s.actor!==" +
      JSON.stringify(actor) +
      ")return {error:'operator_changed'};";
  return (
    "(()=>{const s=" +
    current +
    ";if(s.page==='tab_inactive')return {error:s.page,commandStarted:false};if(s.login==='login_required')return {error:s.login};if(s.challenge)return {error:'verification_required'};if(s.page!=='ready')return {error:s.page};" +
    check +
    "return (" +
    code +
    ");})()"
  );
}

// Explicit diagnostic, independently callable even without a delivery. The
// returned shape deliberately omits raw operator IDs, labels and menu points.
export async function inspectConsoleIdentity(
  win: BrowserWindow,
  manager: BrowserGuestManager,
  session: string | undefined,
  vendor: string,
  account: string,
  live: () => boolean,
) {
  const missing = (state: IdentityState["page"]) => ({ ...emptyState(state), focus: "unknown" });
  if (!identityRules(vendor)) return missing("unsupported");
  if (!session || !live() || win.isDestroyed()) return missing("panel_unavailable");
  const candidates = webContents
    .getAllWebContents()
    .filter(
      (g) =>
        !g.isDestroyed() &&
        g.getType() === "webview" &&
        g.hostWebContents === win.webContents &&
        manager.isActiveLocalGuest(g.id, win.id, session),
    );
  const guest = candidates[0];
  if (!guest || candidates.length !== 1) return missing("panel_unavailable");
  const valid = () =>
    live() &&
    !win.isDestroyed() &&
    !win.isMinimized() &&
    win.isVisible() &&
    !guest.isDestroyed() &&
    guest.hostWebContents === win.webContents;
  const held = manager.reserveConsoleGuest(guest.id, win.id, session, valid);
  if (!held) return missing("control_held");
  try {
    const {
      page,
      login,
      account: owner,
      operator,
    } = await browserEvidence(guest, vendor, account, held.current);
    if (!held.current()) return missing("navigation_changed");
    return {
      page,
      login,
      account: owner,
      operator,
      focus: consoleWindowFocused(win) ? "foreground" : "background",
    };
  } finally {
    held.release();
  }
}

// Pin the original document before asking the SDK. Never adopt a tab that
// became active or arrived while the signed request was in flight.
export function captureIdentityPage(
  win: BrowserWindow,
  manager: BrowserGuestManager,
  session: string | undefined,
  current: () => boolean,
) {
  const active = () =>
    !win.isDestroyed() && current() && !!session
      ? webContents
          .getAllWebContents()
          .filter(
            (g) =>
              !g.isDestroyed() &&
              g.getType() === "webview" &&
              g.hostWebContents === win.webContents &&
              manager.isActiveLocalGuest(g.id, win.id, session),
          )
      : [];
  const pages = active();
  const initial = pages.length === 1 ? pages[0] : undefined;
  const url = initial?.getURL();
  let changed = false;
  const invalidate = () => {
    changed = true;
  };
  initial?.on("did-start-navigation", invalidate);
  return {
    async check(vendor: string, account: string, live: () => boolean) {
      if (!initial) return { ...emptyState("panel_unavailable"), focus: "unknown" };
      const valid = () => {
        if (!live() || changed || initial.isDestroyed() || initial.getURL() !== url) return false;
        const found = active();
        return found.length === 1 && found[0] === initial;
      };
      if (!valid()) return { ...emptyState("navigation_changed"), focus: "unknown" };
      return inspectConsoleIdentity(win, manager, session, vendor, account, valid);
    },
    dispose() {
      if (initial && !initial.isDestroyed()) initial.off("did-start-navigation", invalidate);
    },
  };
}

// 只有持有前台租约的执行器可调用。两次命中同一入口后，在隔离世界再次检查并只切换
// 该 div，不按文字、坐标或抽屉内的按钮点击。页面换代或遮挡时绝不补点。
export async function toggleAccountDrawer(
  guest: WebContents,
  vendor: string,
  url: string,
  account: string,
  point: { x: number; y: number },
  key: string,
  closeFor?: string,
) {
  const drawer = identityRules(vendor)?.drawer;
  if (!drawer || guest.isDestroyed() || guest.getURL() !== url || guest.isLoadingMainFrame())
    throw new Error("navigation_changed");
  const config = JSON.stringify({ drawer, point, key, closeFor });
  const script = `(()=>{
    const {drawer,point,key,closeFor}=${config};
    const s=${probeCode(vendor, url, account)};
    if(s.page!=="ready"||s.login==="login_required"||innerWidth>drawer.width)return false;
    const nodes=Array.from(document.querySelectorAll(drawer.toggle)).filter(e=>e.getClientRects().length&&e.checkVisibility({opacityProperty:true,visibilityProperty:true}));
    const a=nodes[0];
    if(nodes.length!==1||!(a instanceof HTMLDivElement)||a.closest('a,button,form,main,article,table,[role=dialog],[inert],[hidden],[aria-hidden=true],[aria-disabled=true],[contenteditable=true]')||
       a.querySelector('a,button,input,select,textarea,[role=button],[onclick]'))return false;
    const box=a.getBoundingClientRect();
    if(box.width<8||box.width>64||box.height<8||box.height>64||
       Math.round(box.x+box.width/2)!==point.x||Math.round(box.y+box.height/2)!==point.y||
       !a.contains(document.elementFromPoint(point.x,point.y)))return false;
    if(!closeFor){
      if(s.drawerOpen||!s.menu?.drawer||s.menu.x!==point.x||s.menu.y!==point.y)return false;
      globalThis.__rexynDrawer=undefined;
      globalThis.__rexynOpened=(token,node)=>token===key&&a===node;
    }else{
      if(!globalThis.__rexynOpened?.(key,a)||!s.drawerOpen||s.account!=="verified"||s.operator!=="verified"||s.actor!==closeFor)return false;
      delete globalThis.__rexynOpened;
      // 不保存编号。临时标记不跨文档、不跨步骤、不进被动观察；头像变化或人手介入即作废。
      const deadline=performance.now()+8000;
      const stop=()=>{
        observer.disconnect();
        for(const type of ["visibilitychange","pointerdown","keydown","pagehide"])window.removeEventListener(type,invalidate,true);
        if(globalThis.__rexynDrawer===check)delete globalThis.__rexynDrawer;
      };
      // 策略列表查询会向已核实的搜索框发送 Enter。账号菜单内的按键仍立即失效。
      const invalidate=e=>{
        if(!e.isTrusted)return;
        if(e.type==="keydown"&&e.key==="Enter"&&e.target instanceof HTMLInputElement&&
           ["text","search"].includes(e.target.type)&&!e.target.closest(drawer.toggle))return;
        stop();
      };
      const observer=new MutationObserver(stop);
      const check=(token,node)=>{
        if(observer.takeRecords().length){stop();return false}
        return token===key&&node===a&&a.isConnected&&performance.now()<deadline;
      };
      observer.observe(a,{attributes:true,characterData:true,subtree:true,childList:true});
      for(const type of ["visibilitychange","pointerdown","keydown","pagehide"])window.addEventListener(type,invalidate,true);
      globalThis.__rexynDrawer=check;
      setTimeout(stop,8000);
    }
    a.click();
    return true;
  })()`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const toggled: unknown = await Promise.race([
      guest.executeJavaScriptInIsolatedWorld(1801, [{ code: script }]),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), 2500);
      }),
    ]);
    if (toggled !== true) throw new Error("account_unverified");
  } finally {
    clearTimeout(timer);
  }
}
