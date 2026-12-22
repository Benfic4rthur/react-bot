import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import type { PhonePushSubscription, PreparedPush } from "@openbot/contracts/phone-link";

const RECORD_SIZE = 4_096;
const MAX_PLAIN_BYTES = 3_000;
const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;
const KEEP_SECONDS = 12 * 60 * 60;

export interface PushKeys {
  publicKey: string;
  privateKey: string;
}

export function createPushKeys(): PushKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]);
  return {
    publicKey: point.toString("base64url"),
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
  };
}

export function pushAuthorization(keys: PushKeys, endpoint: string, subject: string, nowMs: number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(nowMs / 1_000) + TOKEN_LIFETIME_SECONDS,
    sub: subject,
  })}`;
  const key = createPrivateKey({ key: Buffer.from(keys.privateKey, "base64url"), format: "der", type: "pkcs8" });
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}

export function encryptPush(
  subscription: PhonePushSubscription,
  text: string,
  fixed?: { privateKey: Buffer; salt: Buffer },
): Buffer {
  const plain = Buffer.from(text);
  if (plain.length > MAX_PLAIN_BYTES) throw new Error("The push message is too long.");
  const phonePublic = Buffer.from(subscription.p256dh, "base64url");
  const ecdh = createECDH("prime256v1");
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const ownPublic = ecdh.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const seed = Buffer.from(
    hkdfSync(
      "sha256",
      ecdh.computeSecret(phonePublic),
      Buffer.from(subscription.auth, "base64url"),
      Buffer.concat([Buffer.from("WebPush: info\0"), phonePublic, ownPublic]),
      32,
    ),
  );
  const key = Buffer.from(hkdfSync("sha256", seed, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", seed, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([ownPublic.length]),
    ownPublic,
    cipher.update(Buffer.concat([plain, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

export function preparePush(
  keys: PushKeys,
  subject: string,
  subscription: PhonePushSubscription,
  text: string,
): PreparedPush {
  return {
    endpoint: subscription.endpoint,
    authorization: pushAuthorization(keys, subscription.endpoint, subject, Date.now()),
    body: encryptPush(subscription, text).toString("base64url"),
  };
}

export type PushResult = "sent" | "gone" | "failed";

export async function sendPush(options: {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  keys: PushKeys;
  subject: string;
  subscription: PhonePushSubscription;
  text: string;
}): Promise<PushResult> {
  const { subscription } = options;
  try {
    const response = await options.fetch(subscription.endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization: pushAuthorization(options.keys, subscription.endpoint, options.subject, Date.now()),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(KEEP_SECONDS),
        Urgency: "high",
      },
      body: new Uint8Array(encryptPush(subscription, options.text)),
    });
    await response.body?.cancel();
    if (response.ok) return "sent";
    return response.status === 404 || response.status === 410 ? "gone" : "failed";
  } catch {
    return "failed";
  }
}
