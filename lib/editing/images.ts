export async function prepareImage(file: File) {
  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png = signature.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10";
  const jpg = signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
  const webp = String.fromCharCode(...signature.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...signature.slice(8, 12)) === "WEBP";
  if (!png && !jpg && !webp) throw new Error("Choose a PNG, JPEG, or WebP image.");
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "none" }); }
  catch { throw new Error("This image could not be decoded. Choose another image."); }
  const { width, height } = bitmap;
  if (!webp) { bitmap.close(); return { image: new Blob([file], { type: png ? "image/png" : "image/jpeg" }), format: png ? "png" as const : "jpg" as const, width, height }; }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image conversion is unavailable in this browser.");
    context.drawImage(bitmap, 0, 0);
    const image = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!image) throw new Error("This WebP could not be converted. Try a PNG image.");
    return { image, format: "png" as const, width, height };
  } finally { bitmap.close(); canvas.width = 0; canvas.height = 0; }
}

