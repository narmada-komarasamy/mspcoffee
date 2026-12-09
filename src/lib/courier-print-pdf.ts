export type PrintSource = { label: string; url: string };

async function printableImage(blob: Blob) {
  const image = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  // Limit print resolution for large scans and retain the original attachment in storage.
  const scale = Math.min(1, 2400 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  try {
    const drawing = canvas.getContext('2d', { alpha: false });
    if (!drawing) throw new Error('Image printing is unavailable in this browser.');
    drawing.fillStyle = '#fff';
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => {
        if (result) resolve(result);
        else reject(new Error('The scan could not be converted for printing.'));
      }, 'image/jpeg', 0.94);
    });
    return await jpeg.arrayBuffer();
  } finally {
    image.close();
    canvas.width = 0;
  }
}

export async function makeCourierPrintPdf(sources: PrintSource[], title: string): Promise<Blob> {
  if (!sources.length) throw new Error('Choose at least one document to print.');
  const { PDFDocument, PageSizes } = await import('pdf-lib');
  const output = await PDFDocument.create();
  output.setTitle(title);

  for (const source of sources) {
    const response = await fetch(source.url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${source.label} could not be loaded. Please retry.`);
    const blob = await response.blob();
    try {
      if (blob.type === 'application/pdf') {
        const document = await PDFDocument.load(await blob.arrayBuffer());
        if (!document.getPageCount()) throw new Error('This PDF has no pages.');
        if (sources.length === 1) return blob;
        const pages = await output.copyPages(document, document.getPageIndices());
        pages.forEach(page => output.addPage(page));
      } else if (['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) {
        const image = await output.embedJpg(await printableImage(blob));
        const [width, height] = PageSizes.A4;
        const page = output.addPage(image.width > image.height ? [height, width] : [width, height]);
        const dimensions = image.scaleToFit(page.getWidth() - 56, page.getHeight() - 56);
        page.drawImage(image, {
          x: (page.getWidth() - dimensions.width) / 2,
          y: (page.getHeight() - dimensions.height) / 2,
          ...dimensions,
        });
      } else {
        throw new Error('Unsupported file type.');
      }
    } catch {
      throw new Error(`${source.label} could not be read for printing. Open the file separately to check it.`);
    }
  }
  return new Blob([new Uint8Array(await output.save())], { type: 'application/pdf' });
}
