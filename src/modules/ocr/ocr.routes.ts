import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { OcrError, type OcrService } from './ocr.service.js';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_TYPES.has(file.mimetype)) {
      cb(new Error('INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

function handleUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('image')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({
        success: false,
        error: { code: 'FILE_TOO_LARGE', message: 'Image must be 5MB or smaller.' },
      });
      return;
    }

    if (err instanceof Error && err.message === 'INVALID_FILE_TYPE') {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_FILE_TYPE', message: 'Only JPG, PNG, and WEBP images are allowed.' },
      });
      return;
    }

    res.status(400).json({
      success: false,
      error: { code: 'UPLOAD_FAILED', message: 'Failed to process uploaded image.' },
    });
  });
}

export interface OcrRouterDeps {
  ocr: OcrService;
}

export function ocrRouter(deps: OcrRouterDeps): Router {
  const router = Router();

  router.post('/', handleUpload, async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({
        success: false,
        error: { code: 'NO_IMAGE', message: 'Please upload an image.' },
      });
      return;
    }

    try {
      const text = await deps.ocr.extractText(req.file.buffer, req.file.mimetype);
      res.json({ success: true, data: { text } });
    } catch (err: unknown) {
      if (err instanceof OcrError) {
        res.status(err.status).json({
          success: false,
          error: { code: err.code, message: err.message },
        });
        return;
      }

      console.error('OCR server error:', err instanceof Error ? err.message : String(err));
      res.status(500).json({
        success: false,
        error: { code: 'OCR_SERVER_ERROR', message: 'Unexpected error while reading image.' },
      });
    }
  });

  return router;
}