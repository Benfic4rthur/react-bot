export type ReaderEngineKind = "kokoro" | "piper";

export interface ReaderSpeechRequest {
  id: number;
  addonPath: string;
  modelDirectory: string;
  kind: ReaderEngineKind;
  speakerId: number;
  speed: number;
  pauseMs: number;
  text: string;
}

export type ReaderSpeechResponse = { id: number; wavBase64: string; seconds: number } | { id: number; error: string };

export interface ReaderSpeechHostProcess {
  send(request: ReaderSpeechRequest): void;
  onResponse(listener: (response: ReaderSpeechResponse) => void): void;
  onExit(listener: () => void): void;
  kill(): void;
}
