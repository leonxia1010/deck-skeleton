import { isIP } from "node:net";
import { hostname } from "node:os";
import { DeckError, plainMessage } from "./error.ts";
import { dump } from "./json.ts";

type Asked = "loopback" | "network" | "elsewhere";
type Caller = { url: URL; local: boolean; near: boolean };
type Service = {
  handle(req: Request, ip: string, lan: boolean): Response | Promise<Response>;
};

const WRONG_ADDRESS = "打开的地址不对。用启动时给的那个地址打开，如 http://127.0.0.1:8765/";
const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
const PLAIN = ["/api/fonts", "/api/archive/view", "/api/grid", "/api/master"];
const ELSEWHERE =
  "用这个地址打不开这份稿子。在开着这个服务的那台电脑上用 127.0.0.1 或 localhost 打开；别的设备用 serve --lan 打印的那个地址打开";

function headers(kind: string): HeadersInit {
  return { "Content-Type": kind, "Cache-Control": "no-store" };
}

export function reply(status: number, body: BodyInit, kind: string): Response {
  return new Response(body, { status, headers: headers(kind) });
}

export function json(status: number, body: Parameters<typeof dump>[0]): Response {
  return reply(status, dump(body), "application/json");
}

const bare = (name: string) => name.toLowerCase().replace(/\.$/, "");

function askedAs(req: Request, lan: boolean): Asked {
  const host = /^(\[[^\]]*\]|[^:]*)(:\d+)?$/.exec(req.headers.get("host") ?? ""),
    name = bare(host?.[1] ?? "");
  if (LOOPBACK.includes(name)) return "loopback";
  const network =
    isIP(name.replace(/^\[|\]$/g, "")) > 0 ||
    /^[^.]+$/.test(name) ||
    name.endsWith(".local") ||
    (name !== "" && name === bare(hostname()));
  return lan && network ? "network" : "elsewhere";
}

function elsewhere(path: string): Response {
  return path.startsWith("/api/") && !PLAIN.includes(path)
    ? json(403, { error: ELSEWHERE })
    : reply(403, ELSEWHERE, "text/plain; charset=utf-8");
}

function foreign(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return true;
  const origin = req.headers.get("origin");
  return origin !== null && origin !== new URL(req.url).origin;
}

export function admit(req: Request, ip: string, lan: boolean): Response | Caller {
  if (!URL.canParse(req.url)) return json(400, { error: WRONG_ADDRESS });
  const url = new URL(req.url),
    asked = askedAs(req, lan);
  if (asked === "elsewhere") return elsewhere(url.pathname);
  if (req.method !== "GET" && foreign(req))
    return json(403, { error: "别的网站不能改这份稿子，只有这个审稿页能改" });
  const local = LOCAL.has(ip);
  return { url, local, near: local && asked === "loopback" };
}

async function lanIp(): Promise<string> {
  const s = await Bun.udpSocket({ connect: { hostname: "10.255.255.255", port: 1 } });
  try {
    return s.address.address;
  } finally {
    s.close();
  }
}

export async function listen(service: Service, port: number, lan: boolean): Promise<void> {
  try {
    Bun.serve({
      hostname: lan ? "0.0.0.0" : "127.0.0.1",
      port,
      idleTimeout: 0,
      development: false,
      fetch: (req, server) => service.handle(req, server.requestIP(req)?.address ?? "", lan),
      error: e => {
        const said = plainMessage(e);
        console.error(said ?? e);
        return reply(500, said ?? "出错了", "text/plain; charset=utf-8");
      },
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "EADDRINUSE")
      throw new DeckError(`端口 ${port} 已经有程序在用，换一个：--port 9000`);
    throw e;
  }
  console.log(`审稿地址：http://127.0.0.1:${port}/`);
  if (lan) console.log(`同一个网络里的其他设备：http://${await lanIp()}:${port}/`);
}
