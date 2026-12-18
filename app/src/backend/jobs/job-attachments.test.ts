import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseSendJobMessageInput, splitJobMessageAttachments } from "@openbot/contracts/ipc-jobs";
import { afterEach, describe, expect, it } from "vitest";
import { deleteJobAttachments, saveJobAttachments, withAttachmentList } from "./job-attachments";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function projectFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "reactbot-attachments-"));
  folders.push(folder);
  return folder;
}

describe("job attachments", () => {
  it("saves files in the project, keeps them out of git and lists them in the message", () => {
    const project = projectFolder();
    mkdirSync(join(project, ".git"));
    const now = new Date("2026-12-18T01:42:05Z");
    const paths = saveJobAttachments(
      project,
      [
        { name: "spec.pdf", dataBase64: Buffer.from("pdf").toString("base64") },
        { name: "spec.pdf", dataBase64: Buffer.from("again").toString("base64") },
      ],
      now,
    );

    expect(paths.map((path) => basename(path))).toEqual(["20261218-014205-spec.pdf", "20261218-014205-spec (2).pdf"]);
    expect(readFileSync(paths[1] ?? "", "utf8")).toBe("again");
    expect(readFileSync(join(project, ".git", "info", "exclude"), "utf8")).toBe(".reactbot/\n");

    saveJobAttachments(project, [{ name: "a.png", dataBase64: "AA==" }], now);
    expect(readFileSync(join(project, ".git", "info", "exclude"), "utf8")).toBe(".reactbot/\n");

    const text = withAttachmentList("Leia isso", paths);
    expect(splitJobMessageAttachments(text)).toEqual({ text: "Leia isso", attachmentPaths: paths });
  });

  it("accepts a message with only attachments and rejects unsafe names", () => {
    expect(
      parseSendJobMessageInput({ jobId: "job_1", text: " ", attachments: [{ name: "a.png", dataBase64: "AA==" }] }),
    ).toEqual({ jobId: "job_1", text: "", attachments: [{ name: "a.png", dataBase64: "AA==" }] });
    expect(() =>
      parseSendJobMessageInput({ jobId: "job_1", text: "x", attachments: [{ name: "../a.png", dataBase64: "AA==" }] }),
    ).toThrow();
    expect(() =>
      parseSendJobMessageInput({ jobId: "job_1", text: "x", attachments: [{ name: "run.exe", dataBase64: "AA==" }] }),
    ).toThrow();
    expect(() => parseSendJobMessageInput({ jobId: "job_1", text: " " })).toThrow();
  });

  it("deletes only the job's own attachment files", () => {
    const project = projectFolder();
    const now = new Date("2026-12-18T01:42:05Z");
    const [mine] = saveJobAttachments(project, [{ name: "mine.pdf", dataBase64: "AA==" }], now);
    const [other] = saveJobAttachments(project, [{ name: "other.pdf", dataBase64: "AA==" }], now);
    const outside = join(project, "keep.txt");
    writeFileSync(outside, "x");

    deleteJobAttachments(project, [mine ?? "", outside]);

    expect(existsSync(mine ?? "")).toBe(false);
    expect(existsSync(other ?? "")).toBe(true);
    expect(existsSync(outside)).toBe(true);
  });
});
