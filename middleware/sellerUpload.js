const multer = require('multer');
const fs = require('fs/promises');
const path = require('path');

const folder = path.join(__dirname, '../Public/uploads/products');

const storage = multer.diskStorage({
    destination(req, file, cb) {
        cb(null, folder);
    },
    filename(req, file, cb) {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, Date.now() + '-' + Math.random().toString(36).slice(2) + ext);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 3 * 1024 * 1024, files: 1 },
    fileFilter(req, file, cb) {
        const allowed = ['image/jpeg', 'image/png', 'image/webp'];
        const ext = path.extname(file.originalname).toLowerCase();

        if (!allowed.includes(file.mimetype) ||
            !['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
            return cb(new Error('Only JPG, PNG and WebP allowed'));
        }

        cb(null, true);
    }
});

async function saveImage(file) {
    if (!file) return null;
    return '/uploads/products/' + file.filename;
}

async function removeImage(image) {
    if (!image || !/^\/uploads\/products\/[\w.-]+$/.test(image)) return;

    await fs.unlink(path.join(folder, path.basename(image))).catch(() => {});
}

module.exports = { upload, saveImage, removeImage };