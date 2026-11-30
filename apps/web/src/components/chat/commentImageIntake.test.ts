import { describe, expect, it } from "vite-plus/test";

import type { ComposerImageAttachment } from "../../composerDraftStore";
import {
  attachCommentImages,
  pastedCommentImages,
  registerCommentImageIntake,
} from "./commentImageIntake";

const png = (name: string) => new File(["x"], name, { type: "image/png" });
const stored = (file: File, id: string): ComposerImageAttachment => ({
  type: "image",
  id,
  name: file.name,
  mimeType: file.type,
  sizeBytes: file.size,
  previewUrl: "blob:preview",
  file,
});

describe("comment images", () => {
  it("keeps only the images of a paste", () => {
    const text = new File(["x"], "notes.txt", { type: "text/plain" });
    const data = { files: [png("shot.png"), text] } as unknown as DataTransfer;
    expect(pastedCommentImages(data).map((file) => file.name)).toEqual(["shot.png"]);
  });

  it("links the images the newest composer kept", async () => {
    expect(await attachCommentImages([png("a.png")])).toBeNull();
    const unregisterOlder = registerCommentImageIntake(async () => []);
    const unregister = registerCommentImageIntake(async (files) =>
      files.map((file, index) => stored(file, `id${index}`)),
    );
    expect(await attachCommentImages([png("a.png"), png("b.png")])).toBe(
      "![a.png](t3-context://v1/image/image_id0) ![b.png](t3-context://v1/image/image_id1)",
    );
    unregister();
    // The older composer kept nothing, so the comment links nothing.
    expect(await attachCommentImages([png("a.png")])).toBeNull();
    unregisterOlder();
  });
});
