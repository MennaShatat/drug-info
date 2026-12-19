import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { VoiceError, type NeedsInput, type VoiceService } from './voice.service.js';

const ALLOWED_AUDIO_TYPES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/vnd.wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/x-m4a',
]);

const MAX_AUDIO_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TTS_TEXT_CHARS = 4000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const cleanMime = file.mimetype.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_AUDIO_TYPES.has(cleanMime)) {
      cb(new Error('INVALID_AUDIO_TYPE'));
      return;
    }
    cb(null, true);
  },
});

function handleAudioUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('audio')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      res.status(400).json({
        success: false,
        error: { code: 'AUDIO_TOO_LARGE', message: 'Recording must be 10MB or smaller.' },
      });
      return;
    }

    if (err instanceof Error && err.message === 'INVALID_AUDIO_TYPE') {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_AUDIO_TYPE', message: 'Unsupported audio format.' },
      });
      return;
    }

    res.status(400).json({
      success: false,
      error: { code: 'AUDIO_UPLOAD_FAILED', message: 'Failed to process audio recording.' },
    });
  });
}

function parseLanguage(value: unknown): 'ar' | 'en' | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'ar' || normalized === 'en') return normalized;
  return undefined;
}

function parseNeedsInput(value: unknown): NeedsInput | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const question = typeof record.question === 'string' ? record.question.trim() : '';
  if (!question) return undefined;
  const options = Array.isArray(record.options)
    ? record.options.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    : [];
  return { question, options };
}

export interface VoiceRouterDeps {
  voice: VoiceService;
}

export function voiceRouter(deps: VoiceRouterDeps): Router {
  const router = Router();

  router.post('/transcribe', handleAudioUpload, async (req: Request, res: Response) => {
    if (!req.file) {
      res.status(400).json({
        success: false,
        error: { code: 'NO_AUDIO', message: 'Please record or upload an audio clip.' },
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const language = parseLanguage(body.language);

    try {
      const result = await deps.voice.transcribe(req.file.buffer, req.file.mimetype, language);
      res.json({ success: true, data: result });
    } catch (err: unknown) {
      if (err instanceof VoiceError) {
        res.status(err.status).json({
          success: false,
          error: { code: err.code, message: err.message },
        });
        return;
      }

      console.error('Voice transcribe error:', err instanceof Error ? err.message : String(err));
      res.status(500).json({
        success: false,
        error: { code: 'VOICE_SERVER_ERROR', message: 'Could not transcribe voice recording right now.' },
      });
    }
  });

  router.post('/tts', async (req: Request, res: Response) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text.trim() : '';

    if (!text) {
      res.status(400).json({
        success: false,
        error: { code: 'EMPTY_TEXT', message: 'Text is required.' },
      });
      return;
    }

    if (text.length > MAX_TTS_TEXT_CHARS) {
      res.status(400).json({
        success: false,
        error: { code: 'TEXT_TOO_LONG', message: 'Message is too long to read aloud.' },
      });
      return;
    }

    const language = parseLanguage(body.language);
    const needsInput = parseNeedsInput(body.needsInput ?? body.needs_input);

    try {
      const { audio, contentType } = await deps.voice.synthesize(text, language, needsInput);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(audio);
    } catch (err: unknown) {
      if (err instanceof VoiceError) {
        res.status(err.status).json({
          success: false,
          error: { code: err.code, message: err.message },
        });
        return;
      }

      console.error('Voice TTS error:', err instanceof Error ? err.message : String(err));
      res.status(500).json({
        success: false,
        error: { code: 'VOICE_SERVER_ERROR', message: 'Audio playback is unavailable right now.' },
      });
    }
  });

  return router;
}