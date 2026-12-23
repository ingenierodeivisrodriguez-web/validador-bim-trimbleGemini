import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, LookupFunction } from "node:net";
import { AppError } from "../middleware/errorHandler";
import { NotificationMessage } from "../types/notification";

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

/** Solo https a un dominio: nunca a una dirección IP ni a otro puerto. */
export function parseWebhookUrl(value: unknown): string {
  let url: URL | null = null;
  try {
    url = typeof value === "string" && value.length <= 1000 ? new URL(value.trim()) : null;
  } catch {
    url = null;
  }
  const host = url?.hostname.replace(/^\[|\]$/g, "") ?? "";
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password || isIP(host) || !host.includes(".")) {
    throw invalid("El webhook debe ser una dirección https:// de un dominio público.");
  }
  return url.toString();
}

const internal = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) internal.addSubnet(net, bits, "ipv4");

/** IPv6 solo del rango público 2000::/3, sin los túneles que esconden una IPv4. */
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const tunnelV6 = new BlockList();
tunnelV6.addSubnet("2002::", 16, "ipv6");
tunnelV6.addSubnet("2001::", 32, "ipv6");

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !internal.check(address, "ipv4");
  return isIP(address) === 6 && globalV6.check(address, "ipv6") && !tunnelV6.check(address, "ipv6");
}

/** Se revisa la dirección a la que de verdad se conecta, no una consulta aparte. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new Error("internal address"), "", 0);
    }
    if (options.all) return callback(null, addresses as never);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

export type PostWebhook = (url: string, body: string) => Promise<number>;

/** Código de respuesta. No sigue redirecciones ni lee el contenido. */
const postJson: PostWebhook = (url, body) =>
  new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST", lookup: publicLookup, signal: AbortSignal.timeout(10_000),
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      },
      (res) => {
        res.destroy();
        resolve(res.statusCode ?? 0);
      }
    );
    req.on("error", reject);
    req.end(body);
  });

let post: PostWebhook = postJson;

/** Solo para las pruebas. */
export function setWebhookPost(fake: PostWebhook | null) {
  post = fake ?? postJson;
}

/** `text` es el campo que leen Slack, Google Chat y Teams. */
export async function sendWebhook(url: string, message: NotificationMessage, projectUrl: string): Promise<void> {
  const text = [message.subject, ...message.lines.map((l) => `• ${l}`), projectUrl].join("\n");
  const body = JSON.stringify({ text });
  let status: number;
  try {
    status = await post(url, body);
  } catch {
    throw new AppError(502, "WEBHOOK_ERROR", "No se pudo conectar con el webhook.");
  }
  if (status < 200 || status >= 300) throw new AppError(502, "WEBHOOK_ERROR", `El webhook respondió ${status}.`);
}
