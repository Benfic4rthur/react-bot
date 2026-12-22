import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  HEAT_ALERT_DEFAULT,
  type PhonePushSubscription,
  type RemoteHeatInput,
  randomBytes,
  readHeatLimit,
  readPushSubscription,
  toBase64Url,
} from "@openbot/contracts/phone-link";
import { type DynamicRecord, isDynamicRecord, isString, isValueArray } from "@openbot/contracts/runtime-values";
import { isMissingFileError } from "../../backend/file-errors";
import type { SecretStorageCipher } from "../secret-storage-cipher";
import { createPushKeys, type PushKeys } from "./web-push";

export interface SavedPhone {
  id: string;
  name: string;
  key: string;
  pairedAt: string;
  lastSeenAt: string | null;
  push: PhonePushSubscription | null;
}

export interface SavedRemoteControl {
  hostToken: string;
  pushKeys: PushKeys;
  keepAwake: boolean;
  removalPending: boolean;
  commands: boolean;
  quotaKey: string | null;
  heat: RemoteHeatInput;
  phones: SavedPhone[];
}

export interface RemoteControlStore {
  read(): SavedRemoteControl;
  write(value: SavedRemoteControl): void;
}

export function createRemoteControlStore(file: string, cipher: () => SecretStorageCipher): RemoteControlStore {
  return {
    read() {
      let stored: Buffer;
      try {
        stored = readFileSync(file);
      } catch (error) {
        if (isMissingFileError(error)) return freshRemoteControl();
        throw error;
      }
      const { decrypt } = cipher();
      try {
        return readSaved(JSON.parse(decrypt(stored))) ?? freshRemoteControl();
      } catch {
        return freshRemoteControl();
      }
    },
    write(value) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, cipher().encrypt(JSON.stringify(value)), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
  };
}

export function freshRemoteControl(): SavedRemoteControl {
  return {
    hostToken: toBase64Url(randomBytes(32)),
    pushKeys: createPushKeys(),
    keepAwake: true,
    removalPending: false,
    commands: true,
    quotaKey: null,
    heat: { on: false, alertAt: HEAT_ALERT_DEFAULT, autoOff: false },
    phones: [],
  };
}

function readSaved(value: unknown): SavedRemoteControl | null {
  if (!isDynamicRecord(value) || !isString(value.hostToken) || !isDynamicRecord(value.pushKeys)) return null;
  const { publicKey, privateKey } = value.pushKeys;
  if (!isString(publicKey) || !isString(privateKey) || !isValueArray(value.phones)) return null;
  return {
    hostToken: value.hostToken,
    pushKeys: { publicKey, privateKey },
    keepAwake: value.keepAwake !== false,
    removalPending: value.removalPending === true,
    commands: value.commands === true || (value.commands === undefined && value.phones.length === 0),
    quotaKey: isString(value.quotaKey) ? value.quotaKey : null,
    heat: readHeat(value.heat),
    phones: value.phones.flatMap((phone) => (isDynamicRecord(phone) ? readPhone(phone) : [])),
  };
}

function readHeat(value: unknown): RemoteHeatInput {
  if (!isDynamicRecord(value)) return { on: false, alertAt: HEAT_ALERT_DEFAULT, autoOff: false };
  const limit = readHeatLimit(value) ?? { alertAt: HEAT_ALERT_DEFAULT, autoOff: false };
  return { on: value.on === true, ...limit };
}

function readPhone(value: DynamicRecord): SavedPhone[] {
  const { id, name, key, pairedAt, lastSeenAt } = value;
  if (!isString(id) || !isString(name) || !isString(key) || !isString(pairedAt)) return [];
  return [
    {
      id,
      name,
      key,
      pairedAt,
      lastSeenAt: isString(lastSeenAt) ? lastSeenAt : null,
      push: readPushSubscription(value.push),
    },
  ];
}
