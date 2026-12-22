import { useCallback, useEffect, useState } from "react";
import type { useGateway } from "@yggdrasil/client-web";
import type { Attachment, FsListResult, FsReadDocumentTextResult } from "../types.js";
import { onChatAttach } from "./chatAttachBridge.js";

/** Files and folders waiting to go with the next message. */
export function useAttachments(call: ReturnType<typeof useGateway>["call"]) {
  const [attachedFiles, setAttachedFiles] = useState<Attachment[]>([]);

  const attachFile = useCallback((a: Attachment) => {
    setAttachedFiles((prev) => (prev.some((x) => x.relativePath === a.relativePath) ? prev : [...prev, a]));
  }, []);

  // "Send to chat" from the file tree's context menu.
  useEffect(() => onChatAttach(attachFile), [attachFile]);

  const removeAttachment = useCallback((relativePath: string) => {
    setAttachedFiles((prev) => prev.filter((a) => a.relativePath !== relativePath));
  }, []);

  const resolveAttachments = useCallback(
    async (files: Attachment[]): Promise<string> => {
      const blocks = await Promise.all(
        files.map(async (a) => {
          try {
            if (a.external) return await window.yggdrasil.files.readAttachment(a.relativePath);
            if (a.type === "file") {
              // fs.readDocumentText (not fs.read) — extracts real text out
              // of formats fs.read's plain-utf8 decode would corrupt (a
              // PDF's bytes aren't valid utf8), so attaching e.g. a note
              // from notes/ that happens to be a PDF sends usable context
              // instead of garbage.
              const res = await call<FsReadDocumentTextResult>("fs.readDocumentText", {
                relativePath: a.relativePath,
              });
              const suffix = res.truncated ? "\n[...truncated]" : "";
              return `--- ${a.relativePath} ---\n${res.content}${suffix}`;
            }
            const res = await call<FsListResult>("fs.list", { relativePath: a.relativePath });
            const listing = res.entries.map((e) => `- ${e.name}${e.type === "directory" ? "/" : ""}`).join("\n");
            return `--- ${a.relativePath}/ (folder) ---\n${listing || "(empty)"}`;
          } catch (err) {
            // Images and other binaries have no text: give the agent the path so it can open them.
            const path = await window.yggdrasil.files.absolutePath(a.relativePath).catch(() => a.relativePath);
            return `--- ${a.relativePath} --- (failed to read: ${err instanceof Error ? err.message : String(err)}; the file is at ${path})`;
          }
        }),
      );
      return blocks.join("\n\n");
    },
    [call],
  );

  return { attachedFiles, setAttachedFiles, attachFile, removeAttachment, resolveAttachments };
}
