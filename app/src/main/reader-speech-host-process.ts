import { join } from "node:path";
import { utilityProcess } from "electron";
import type { ReaderSpeechHostProcess, ReaderSpeechResponse } from "./reader-speech-protocol";

export function spawnReaderSpeechHost(): ReaderSpeechHostProcess {
  const child = utilityProcess.fork(join(__dirname, "reader-speech-host.js"), [], {
    serviceName: "ReactBot leitura em voz",
    stdio: "ignore",
  });
  return {
    send: (request) => child.postMessage(request),
    onResponse: (listener) => {
      child.on("message", (message: ReaderSpeechResponse) => listener(message));
    },
    onExit: (listener) => {
      child.once("exit", () => listener());
    },
    kill: () => {
      child.kill();
    },
  };
}
