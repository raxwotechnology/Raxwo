/**
 * URL to save for a file uploaded through multer.
 * The shared Cloudinary storage returns a full https URL (or a data: URI when Cloudinary
 * is unavailable) - store those as-is. Disk storage returns a bare file name, which is
 * served from /uploads/<folder>/.
 */
function uploadedFileUrl(file, folder) {
  if (!file) return '';
  const name = String(file.secure_url || file.filename || '');
  if (!name) return '';
  if (/^(https?:|data:)/i.test(name)) return name;
  return `/uploads/${folder}/${name}`;
}

module.exports = { uploadedFileUrl };
