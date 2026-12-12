// Run against an isolated loopback child only, never the shared desktop.
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { tmpdir } from "node:os";
import { RexynBridgeSupervisor } from "../src/main/rexynBridgeSupervisor.ts";

const root = await mkdtemp(join(tmpdir(), "rx-power-"));
const server = createServer();
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
const child = join(root, "fixture");
const events = join(root, "events");
await writeFile(
  child,
  `#!/usr/bin/env node
const http=require("node:http"),fs=require("node:fs");
const port=Number(process.argv[3].split(":").at(-1));
const token="a".repeat(48);
fs.writeFileSync("bridge.token",token,{mode:384});
http.createServer((req,res)=>{
 if(req.headers["x-rexyn-local-token"]!==token){res.writeHead(401);res.end();return}
 if(req.url==="/api/v2/access/power"){
  if(!req.headers["x-rexyn-access"]?.startsWith("v1.")||req.headers["x-rexyn-access"]===process.env.REXYN_ACCESS_DESKTOP_KEY){res.writeHead(403);res.end();return}
  let body="";req.on("data",b=>body+=b);req.on("end",()=>{
    const {action,epoch}=JSON.parse(body);
    fs.appendFileSync("events",action+" "+epoch+"\\n");
    res.end("{}")
  });return;
 }
 res.end("{}");
}).listen(port,"127.0.0.1");
`,
  { mode: 0o700 },
);
const supervisor = new RexynBridgeSupervisor({
  env: {
    REXYN_BRIDGE_BIN: child,
    REXYN_BRIDGE_DATA_DIR: root,
    REXYN_BRIDGE_PORT: String(port),
    PATH: process.env.PATH,
    HOME: root,
  },
  log: () => {},
});
try {
  assert.equal(supervisor.status().origin, "http://127.0.0.1:" + port);
  await supervisor.start();
  const initial = supervisor.status().pid;
  assert(initial > 0);
  const power = async (action) => {
    for (let i = 0; i < 70; i++) {
      if (await supervisor.power(action)) return;
      await wait(50);
    }
    assert.fail("power notification failed");
  };
  await power("suspend");
  await power("resume");
  const rows = (await readFile(events, "utf8")).trim().split("\n");
  assert.match(rows[0], /^suspend /);
  assert.match(rows[1], /^resume /);
  assert(Number(rows[1].split(" ")[1]) > Number(rows[0].split(" ")[1]));
  await supervisor.restart("test");
  assert.notEqual(supervisor.status().pid, initial);
  await power("resume");
  await supervisor.shutdown();
  assert(!supervisor.status().running);
  console.log("power events ordered, managed restart and shutdown OK");
} finally {
  await supervisor.shutdown();
  await rm(root, { recursive: true, force: true });
}
