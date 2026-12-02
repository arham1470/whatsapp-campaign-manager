const path = require('node:path');

const IMAGE_SIGNATURES = [
  {
    ext: '.jpg',
    mimetype: 'image/jpeg',
    match: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  },
  {
    ext: '.png',
    mimetype: 'image/png',
    match: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a,
  },
  {
    ext: '.gif',
    mimetype: 'image/gif',
    match: (buf) =>
      buf.length >= 6 &&
      (buf.subarray(0, 6).toString('ascii') === 'GIF87a' ||
        buf.subarray(0, 6).toString('ascii') === 'GIF89a'),
  },
  {
    ext: '.webp',
    mimetype: 'image/webp',
    match: (buf) =>
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

const PDF_SIGNATURE = {
  ext: '.pdf',
  mimetype: 'application/pdf',
  match: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-',
};

/** Inspect file magic bytes and return `{ ext, mimetype }` or `null` if unsupported. */
function detectAllowedFileType(buffer, { allowPdf = false } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
  for (const sig of IMAGE_SIGNATURES) {
    if (sig.match(buffer)) return { ext: sig.ext, mimetype: sig.mimetype };
  }
  if (allowPdf && PDF_SIGNATURE.match(buffer)) {
    return { ext: PDF_SIGNATURE.ext, mimetype: PDF_SIGNATURE.mimetype };
  }
  return null;
}

/** Validate an uploaded multer file by magic bytes (ignoring spoofable client mimetypes/extensions). */
function assertAllowedUpload(file, { allowPdf = false, label = 'Uploaded file' } = {}) {
  if (!file) return null;
  const detected = detectAllowedFileType(file.buffer, { allowPdf });
  if (!detected) {
    const allowed = allowPdf
      ? 'a valid JPG, PNG, WebP, GIF image or PDF file'
      : 'a valid JPG, PNG, WebP, or GIF image';
    const err = new Error(`${label} must be ${allowed}.`);
    err.expose = true;
    throw err;
  }
  return {
    ext: detected.ext,
    mimetype: detected.mimetype,
    safeOriginalName: path.basename(String(file.originalname || `upload${detected.ext}`)).slice(0, 180),
  };
}

module.exports = {
  detectAllowedFileType,
  assertAllowedUpload,
};
