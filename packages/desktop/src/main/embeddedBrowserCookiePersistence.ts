import { app, session, type Session } from "electron";

/**
 * 让云控制台的登录态跨重启保留。
 *
 * 为什么需要这个：阿里云/腾讯云的登录票据大多写成**会话 Cookie**（没有 Expires）。
 * Chromium 默认在进程退出时丢弃会话 Cookie（除非开启"继续上次会话"），
 * 于是表现就是"每次重开应用都要重新登录一次"——接管流程的第一步就被打断。
 *
 * 做法：定期把控制台域下的会话 Cookie 就地重写为持久 Cookie（给一个到期时间），
 * 下次启动时 Chromium 会正常加载它们。不改动其他站点的 Cookie：
 * 把整站的会话 Cookie 永久化是隐私问题，只对明确需要登录态的控制台域名生效。
 */

const CONSOLE_COOKIE_HOSTS = [
  "aliyun.com",
  "aliyuncs.com",
  "tencent.com",
  "tencentcloud.com",
  "qcloud.com",
  "myqcloud.com",
  "volcengine.com",
  "jd.com",
  "jdcloud.com",
  "ctyun.cn",
  "huaweicloud.com",
  "huaweicloud.cn",
];

const PERSIST_DAYS = 14;
const SWEEP_INTERVAL_MS = 30_000;

export interface CookiePersistenceLogger {
  info: (message: string) => void;
  warn: (message: string, meta?: unknown) => void;
}

function isConsoleCookieHost(host: string): boolean {
  const normalized = host.replace(/^\./, "").toLowerCase();
  return CONSOLE_COOKIE_HOSTS.some(
    (suffix) => normalized === suffix || normalized.endsWith("." + suffix),
  );
}

async function persistSessionCookies(target: Session, logger: CookiePersistenceLogger): Promise<number> {
  let cookies: Awaited<ReturnType<Session["cookies"]["get"]>>;
  try {
    cookies = await target.cookies.get({});
  } catch (error) {
    logger.warn("[browser-cookies] 读取 Cookie 失败", error);
    return 0;
  }

  const deadline = Date.now() / 1000 + PERSIST_DAYS * 24 * 3600;
  let rewritten = 0;
  for (const cookie of cookies) {
    // 只处理会话 Cookie：已有到期时间的保持原样，绝不延长别人设定的生命周期。
    if (!cookie.session) continue;
    if (!cookie.domain || !isConsoleCookieHost(cookie.domain)) continue;

    try {
      await target.cookies.set({
        url: `${cookie.secure ? "https" : "http"}://${cookie.domain.replace(/^\./, "")}${cookie.path || "/"}`,
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path || "/",
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        expirationDate: deadline,
      });
      rewritten += 1;
    } catch (error) {
      logger.warn(`[browser-cookies] 会话 Cookie 持久化失败 name=${cookie.name}`, error);
    }
  }
  if (rewritten > 0) {
    logger.info(`[browser-cookies] 已持久化 ${rewritten} 条控制台会话 Cookie`);
  }
  return rewritten;
}

/** 在应用退出前再扫一次，尽量把最后一次登录的会话 Cookie 落盘。 */
export function installEmbeddedBrowserCookiePersistence(
  partition: string,
  logger: CookiePersistenceLogger,
): () => void {
  const target = session.fromPartition(partition);
  const sweep = () => {
    void persistSessionCookies(target, logger);
  };

  // 定时扫描而不是只在退出时扫：退出钩子里的异步操作不保证跑完，
  // 而登录后的 Cookie 往往在几十秒内就稳定下来。
  const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  timer.unref?.();
  const stopOnQuit = () => {
    clearInterval(timer);
    sweep();
  };
  app.on("before-quit", stopOnQuit);
  // 启动后立即扫一次，把上次残留的会话 Cookie 也补成持久（幂等）。
  app.whenReady().then(sweep).catch(() => {});

  return () => {
    clearInterval(timer);
    app.removeListener("before-quit", stopOnQuit);
  };
}
