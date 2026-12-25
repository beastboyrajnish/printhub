/**
 * Decodes an uploaded image File into an offscreen HTMLCanvasElement with EXIF + user rotation applied.
 * Runs locally in-browser so crop and A4 layout adjustments update at 60fps with zero network lag.
 */
export function loadRotatedImageCanvas(
  file: File,
  rotate: number,
  onReady: (canvas: HTMLCanvasElement) => void,
): () => void {
  let cancelled = false;
  const objUrl = URL.createObjectURL(file);
  const img = new Image();

  img.onload = () => {
    if (cancelled) return;
    const deg = ((rotate % 360) + 360) % 360;
    const swap = deg === 90 || deg === 270;
    const maxDim = 900;
    const rawW = swap ? img.height : img.width;
    const rawH = swap ? img.width : img.height;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH));

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((deg * Math.PI) / 180);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
      onReady(canvas);
    }
    URL.revokeObjectURL(objUrl);
  };

  img.src = objUrl;
  return () => {
    cancelled = true;
    URL.revokeObjectURL(objUrl);
  };
}

/**
 * Downscales large camera images client-side before upload so mobile submissions
 * transfer ~200-400 KB instead of 5-15 MB raw camera files while keeping crisp print DPI.
 */
export async function optimizeImageFileForUpload(
  file: File,
  maxDimension = 2000,
  quality = 0.84,
): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  // Already tiny image: skip re-encoding
  if (file.size <= 350_000) return file;

  return new Promise((resolve) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objUrl);
          resolve(file);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objUrl);
            if (!blob || blob.size >= file.size) {
              resolve(file);
              return;
            }
            const baseName = file.name.replace(/\.[^.]+$/, '') || 'upload';
            resolve(
              new File([blob], `${baseName}.jpg`, {
                type: 'image/jpeg',
                lastModified: Date.now(),
              }),
            );
          },
          'image/jpeg',
          quality,
        );
      } catch {
        URL.revokeObjectURL(objUrl);
        resolve(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };

    img.src = objUrl;
  });
}
