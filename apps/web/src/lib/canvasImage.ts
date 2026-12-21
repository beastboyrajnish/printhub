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
