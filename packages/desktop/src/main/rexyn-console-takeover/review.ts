import type { BrowserWindow, WebContents } from "electron";
import type { BrowserGuestManager } from "../browserView/browserGuestManager.js";
import { createBrowserStepDriver, createInPageComputerDriver } from "../consolePorts.js";
import type { ReviewTicket } from "../consoleWorkflows.js";
import { browserEvidence, evidenceIssue, ticketLocation } from "./browserIdentity.js";
import { identityRules } from "./vendors/registry.js";
import {
  runBoundReview,
  type ReviewReport,
  type ReviewSurface,
  type ReviewOutcome,
} from "../consoleWiring.js";

export function guestIsVisible(window: BrowserWindow, guest: WebContents): boolean {
  return (
    !window.isDestroyed() &&
    window.isVisible() &&
    window.isFocused() &&
    !window.isMinimized() &&
    !guest.isDestroyed() &&
    guest.getType() === "webview" &&
    guest.hostWebContents === window.webContents
  );
}

const refused = (): ReviewReport => ({ result: "window_changed", browser: 0, computer: 0 });

// 仅在隔离世界内读取布尔标志和命中位置。原始文本、链接及截图均不离开主进程。
// 只采用可见账号标记、列表中的精确主体和同站指定链接，不能用正文中碰巧出现的编号代替。
function observation(t: ReviewTicket, verified = false): string {
  const args = JSON.stringify([t.start, t.target, t.label, t.account, t.subject, verified]);
  return `(([start,target,label,account,subject,verified])=>{
    const empty={page:"other",focused:document.visibilityState==="visible",account:false,subject:false,graphical:false};
    if(location.href!==start&&location.href!==target)return empty;
    function position(e){
      if(!e.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}))return;
      const box=e.getBoundingClientRect();
      const x=Math.floor(box.left+box.width/2),y=Math.floor(box.top+box.height/2);
      if(box.width<2||box.height<2||x<0||y<0||x>=innerWidth||y>=innerHeight||!e.contains(document.elementFromPoint(x,y)))return;
      return {x,y};
    }
    const any=(selectors,match)=>[...document.querySelectorAll(selectors)].slice(0,1000).some(e=>{
      const text=e.innerText?.trim();
      return text&&text.length<=128&&match(text)&&position(e);
    });
    if([...document.querySelectorAll('input[type=password],input[autocomplete=one-time-code]')].some(position))return {...empty,page:"login"};
    const owner=verified||any('header,header *,[role=banner],[role=banner] *,[data-account-id],nav [aria-label]',text=>text===account||text.split(/[^a-zA-Z0-9@._-]+/u).includes(account));
    if(location.href===target)return {...empty,page:"target",account:owner,subject:any('td,td *,[role=cell],li,[role=row] a',text=>text===subject)};
    const result={...empty,page:"start",account:owner};
    if(!owner)return result;
    const links=[...document.querySelectorAll("a[href]")].filter(a=>a.href===target && (!a.target||a.target==="_self") &&
      !a.hasAttribute("download")&&!a.hasAttribute("ping")&&!a.hasAttribute("onclick")&&!a.closest('[inert],[aria-disabled=true]')&&position(a));
    if(links.length!==1)return result;
    const link=links[0];
    const text=link.innerText?.trim()||"";
    const graphic=!text&&!!link.querySelector("svg,img,canvas")&&link.getAttribute("aria-label")===label;
    if(!graphic&&text!==label)return result;
    return {...result,point:position(link),graphical:graphic,focused:result.focused&&(!graphic||document.hasFocus())};
  })(${args})`;
}

async function bounded<T>(op: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      op,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("review_expired")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function reviewProblem(issue: string): ReviewOutcome {
  switch (issue) {
    case "login_required":
    case "verification_required":
    case "operator_changed":
    case "account_changed":
    case "permission_denied":
    case "operator_unverified":
    case "account_unverified":
    case "tab_inactive":
      return issue === "verification_required" ? "login_required" : issue;
    case "page_loading":
      return "page_timeout";
    default:
      return "window_changed";
  }
}

export async function executeManagedReview(
  ticket: ReviewTicket,
  window: BrowserWindow,
  guest: WebContents,
  manager: BrowserGuestManager,
  begin: (window: number, guest: number) => Promise<boolean>,
  live: () => boolean,
): Promise<ReviewReport> {
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };
  const until = Date.parse(ticket.expiresAt);
  const adapter = !!identityRules(ticket.vendor);
  const readOnly =
    adapter && !window.isFocused() && !guest.isDestroyed() && guest.getURL() === ticket.target;
  const current = () =>
    !cancelled &&
    live() &&
    Date.now() < until &&
    (readOnly
      ? !window.isDestroyed() &&
        window.isVisible() &&
        !window.isMinimized() &&
        !guest.isDestroyed() &&
        guest.hostWebContents === window.webContents &&
        guest.getType() === "webview" &&
        guest.getURL() === ticket.target
      : guestIsVisible(window, guest));
  if (
    !current() ||
    ticketLocation(ticket.start, guest.getURL(), ticket.login, ticket.vendor) === "other"
  )
    return refused();
  const held = manager.reserveConsoleGuest(guest.id, window.id, ticket.session, current);
  if (!held) return refused();
  window.on("blur", cancel);
  window.on("hide", cancel);
  const browser = readOnly ? undefined : createBrowserStepDriver(held.view);
  let actor = "";
  let sent = false;
  let initialPage = true;
  const invalidate = () => {
    if (!sent) cancel();
  };
  guest.on("did-start-navigation", invalidate);
  try {
    if (!(await begin(window.id, guest.id)) || !held.current()) return refused();
    const inspect = async (): Promise<ReviewSurface> => {
      const end = Math.min(until, Date.now() + (initialPage || sent ? 3400 : 0));
      initialPage = false;
      do {
        if (!held.current()) throw new Error("review_interrupted");
        const raw = guest.getURL();
        const site = ticketLocation(ticket.start, raw, ticket.login, ticket.vendor);
        if (site !== "same" || (raw !== ticket.start && raw !== ticket.target)) {
          return {
            page: site === "login" ? "login" : "other",
            binding: held.binding,
            focused: true,
            account: false,
            subject: false,
            graphical: false,
          };
        }
        if (!guest.isLoadingMainFrame()) {
          if (adapter) {
            const identity = await browserEvidence(
              guest,
              ticket.vendor,
              ticket.account,
              held.current,
            );
            if (!held.current() || guest.getURL() !== raw) throw new Error("review_changed");
            let issue = evidenceIssue(identity);
            if (!issue && actor && actor !== identity.actor) issue = "operator_changed";
            if (issue) {
              if (
                !readOnly &&
                Date.now() < end &&
                ["page_loading", "operator_unverified", "account_unverified"].includes(issue)
              ) {
                await new Promise((resolve) => setTimeout(resolve, 120));
                continue;
              }
              return {
                page: "other",
                binding: held.binding,
                focused: true,
                account: false,
                subject: false,
                graphical: false,
                issue: reviewProblem(issue),
              };
            }
            actor = identity.actor ?? "";
          }
          const surface = await bounded(
            guest.executeJavaScriptInIsolatedWorld(1800, [{ code: observation(ticket, adapter) }]),
            1600,
          );
          if (!held.current() || guest.getURL() !== raw) throw new Error("review_changed");
          const result = { ...surface, binding: held.binding } as ReviewSurface;
          if (
            adapter &&
            result.page === "target" &&
            !result.subject &&
            (readOnly || Date.now() >= end)
          ) {
            return { ...result, issue: "role_unverified" };
          }
          if (
            !result.focused ||
            result.page === "login" ||
            result.page === "other" ||
            Date.now() >= end ||
            (result.account && (result.page === "target" ? result.subject : !sent && result.point))
          )
            return result;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      } while (Date.now() < end + 200);
      throw new Error("review_timeout");
    };
    const checkDispatch = () => {
      if (
        readOnly ||
        sent ||
        !held.current() ||
        guest.isLoadingMainFrame() ||
        guest.getURL() !== ticket.start
      )
        throw new Error("review_stale");
      sent = true;
    };
    return await runBoundReview({
      active: held.current,
      inspect,
      navigate: async () => {
        checkDispatch();
        return (
          !!browser &&
          (await bounded(browser.run({ method: "navigate", url: ticket.target }), 8000)).ok
        );
      },
      capture: async () =>
        !!browser && (await bounded(browser.run({ method: "screenshot" }), 6500)).ok,
      click: async (point) => {
        checkDispatch();
        await bounded(createInPageComputerDriver(held.view).click(point), 3000);
      },
    });
  } finally {
    cancelled = true;
    window.off("blur", cancel);
    window.off("hide", cancel);
    if (!guest.isDestroyed()) guest.off("did-start-navigation", invalidate);
    held.release();
  }
}

export {
  executeAuthority,
  authorityPageStatus,
  observeAuthorityReturn,
  authorityPageReady,
  parseAuthorityTicket,
  type AuthorityTicket,
} from "./authority.js";

export {
  existingReview,
  initialSession,
  initialLocation,
  waitForConsoleChange,
} from "./consoleWindow.js";
export { allowsPassive } from "./webOperator.js";
export { captureIdentityPage, inspectConsoleIdentity, ticketLocation } from "./browserIdentity.js";
