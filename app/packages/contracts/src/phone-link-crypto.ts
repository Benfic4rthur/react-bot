import { fromBase64Url, type PhoneLinkBytes, randomBytes, readRecord, toBase64Url } from "./phone-link";
import type { DynamicRecord } from "./runtime-values";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function joinBytes(...parts: readonly Uint8Array[]): PhoneLinkBytes {
  const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function deriveBits(secret: PhoneLinkBytes, salt: PhoneLinkBytes, info: string): Promise<ArrayBuffer> {
  return crypto.subtle
    .importKey("raw", secret, "HKDF", false, ["deriveBits"])
    .then((key) =>
      crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(info) }, key, 256),
    );
}

async function deriveKey(secret: PhoneLinkBytes, salt: PhoneLinkBytes, info: string): Promise<CryptoKey> {
  const bits = await deriveBits(secret, salt, info);
  return crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function pairingToken(secret: string): Promise<string> {
  return toBase64Url(new Uint8Array(await deriveBits(fromBase64Url(secret), new Uint8Array(0), "tunabot pair token")));
}

export async function sealPairing(secret: string, value: object): Promise<string> {
  const key = await deriveKey(fromBase64Url(secret), new Uint8Array(0), "tunabot pair key");
  const iv = randomBytes(12);
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(value)));
  return toBase64Url(joinBytes(iv, new Uint8Array(body)));
}

export async function openPairing(secret: string, sealed: string): Promise<DynamicRecord | null> {
  const key = await deriveKey(fromBase64Url(secret), new Uint8Array(0), "tunabot pair key");
  const bytes = fromBase64Url(sealed);
  const body = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return readRecord(decoder.decode(body));
}

export interface AgreementKeys {
  privateKey: CryptoKey;
  publicKey: string;
}

export async function createAgreementKeys(): Promise<AgreementKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  return {
    privateKey: pair.privateKey,
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))),
  };
}

export async function agreePhoneKey(privateKey: CryptoKey, peerPublicKey: string, secret: string): Promise<string> {
  const peer = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(peerPublicKey),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, privateKey, 256);
  return toBase64Url(
    new Uint8Array(await deriveBits(new Uint8Array(shared), fromBase64Url(secret), "tunabot phone key")),
  );
}

export async function phoneToken(phoneKey: string): Promise<string> {
  return toBase64Url(
    new Uint8Array(await deriveBits(fromBase64Url(phoneKey), new Uint8Array(0), "tunabot phone token")),
  );
}

type PhoneLinkSide = "phone" | "host";

export class PhoneSession {
  readonly #sendKey: CryptoKey;
  readonly #receiveKey: CryptoKey;
  #sent = 0;
  #received = 0;

  private constructor(sendKey: CryptoKey, receiveKey: CryptoKey) {
    this.#sendKey = sendKey;
    this.#receiveKey = receiveKey;
  }

  static async open(side: PhoneLinkSide, phoneKey: string, phoneNonce: string, hostNonce: string) {
    const salt = joinBytes(fromBase64Url(phoneNonce), fromBase64Url(hostNonce));
    const secret = fromBase64Url(phoneKey);
    const [toHost, toPhone] = await Promise.all([
      deriveKey(secret, salt, "tunabot session to host"),
      deriveKey(secret, salt, "tunabot session to phone"),
    ]);
    return side === "phone" ? new PhoneSession(toHost, toPhone) : new PhoneSession(toPhone, toHost);
  }

  async seal(value: object): Promise<string> {
    this.#sent += 1;
    const count = this.#sent;
    const body = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: counterIv(count) },
      this.#sendKey,
      encoder.encode(JSON.stringify(value)),
    );
    return JSON.stringify({ n: count, c: toBase64Url(new Uint8Array(body)) });
  }

  async open(count: number, body: string): Promise<DynamicRecord | null> {
    if (!Number.isSafeInteger(count) || count <= this.#received) throw new Error("Repeated phone message.");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: counterIv(count) },
      this.#receiveKey,
      fromBase64Url(body),
    );
    if (count <= this.#received) throw new Error("Repeated phone message.");
    this.#received = count;
    return readRecord(decoder.decode(plain));
  }
}

function counterIv(count: number): PhoneLinkBytes {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setBigUint64(4, BigInt(count));
  return iv;
}
