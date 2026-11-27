import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MEDIA_DIR = path.join(process.cwd(), "media");
const MAX_IMAGE_SIZE = 20 * 1024 * 1024; // 20MB

interface ProcessedImage {
  path: string;
  url: string;
  hash: string;
}

function detectImageExtension(buffer: Buffer): string | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return ".png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return ".jpg";
  }
  if (buffer.length >= 6 && (buffer.subarray(0, 6).toString("ascii") === "GIF87a" || buffer.subarray(0, 6).toString("ascii") === "GIF89a")) {
    return ".gif";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  return null;
}

export class MediaManager {
  private static instance: MediaManager;
  private hashToPath: Map<string, string> = new Map();

  private constructor() {
    if (!fs.existsSync(MEDIA_DIR)) {
      fs.mkdirSync(MEDIA_DIR, { recursive: true });
    }
    this.loadExistingImages();
  }

  static getInstance(): MediaManager {
    if (!MediaManager.instance) {
      MediaManager.instance = new MediaManager();
    }
    return MediaManager.instance;
  }

  private loadExistingImages(): void {
    const files = fs.readdirSync(MEDIA_DIR);
    for (const file of files) {
      if (file === ".gitkeep") continue;
      const filePath = path.join(MEDIA_DIR, file);
      if (!fs.statSync(filePath).isFile()) continue;
      const fileContent = fs.readFileSync(filePath);
      const hash = crypto.createHash("sha256").update(fileContent).digest("hex");
      this.hashToPath.set(hash, file);
    }
  }

  private calculateImageHash(buffer: Buffer): string {
    return crypto.createHash("sha256").update(buffer).digest("hex");
  }

  async processAndSaveImage(
    imageBuffer: Buffer,
    _originalName: string,
  ): Promise<ProcessedImage> {
    if (imageBuffer.length > MAX_IMAGE_SIZE) {
      throw new Error("Image size exceeds maximum allowed size (20MB)");
    }

    const detectedExt = detectImageExtension(imageBuffer);
    if (!detectedExt) {
      throw new Error("Unsupported or invalid image file");
    }

    let outputBuffer = imageBuffer;
    let ext = detectedExt;

    // Compress and optimize with sharp when available
    try {
      const sharpMod = await import("sharp");
      const sharpFn = sharpMod.default;
      outputBuffer = await sharpFn(imageBuffer)
        .resize(1200, 2400, {
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({
          quality: 65,
          effort: 4,
        })
        .toBuffer();
      ext = ".webp";
    } catch {
      // Fallback: store validated original image bytes when sharp native bindings aren't installed
    }

    const hash = this.calculateImageHash(outputBuffer);
    if (this.hashToPath.has(hash)) {
      const existingFile = this.hashToPath.get(hash)!;
      return {
        path: path.join(MEDIA_DIR, existingFile),
        url: `/media/${existingFile}`,
        hash,
      };
    }

    const filename = `${crypto.randomBytes(16).toString("hex")}${ext}`;
    const filepath = path.join(MEDIA_DIR, filename);
    fs.writeFileSync(filepath, outputBuffer);
    this.hashToPath.set(hash, filename);

    return {
      path: filepath,
      url: `/media/${filename}`,
      hash,
    };
  }
}
