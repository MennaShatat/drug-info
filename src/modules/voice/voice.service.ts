export interface TranscribeResult {
  text: string;
  language: 'ar' | 'en';
  confidence: number | null;
  lowConfidence: boolean;
  drugSuggestions: string[];
  durationS: number | null;
  warnings: string[];
}

export interface NeedsInput {
  question: string;
  options?: string[];
}

export interface SynthesizeResult {
  audio: Buffer;
  contentType: string;
}

const MIME_TO_EXT = new Map<string, string>([
  ['audio/wav', '.wav'],
  ['audio/wave', '.wav'],
  ['audio/x-wav', '.wav'],
  ['audio/vnd.wave', '.wav'],
  ['audio/mpeg', '.mp3'],
  ['audio/mp3', '.mp3'],
  ['audio/ogg', '.ogg'],
  ['audio/webm', '.webm'],
  ['audio/mp4', '.m4a'],
  ['audio/x-m4a', '.m4a'],
]);

export class VoiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'VoiceError';
    this.status = status;
    this.code = code;
  }
}

export class VoiceService {
  private readonly baseUrl: string;

  constructor(serviceUrl: string | undefined) {
    const raw = serviceUrl?.trim() || 'http://127.0.0.1:8001';
    this.baseUrl = raw.replace(/\/+$/, '');
  }

  async transcribe(buffer: Buffer, mimeType: string, language?: 'ar' | 'en'): Promise<TranscribeResult> {
    const cleanMime = mimeType.split(';')[0]?.trim().toLowerCase() || 'audio/wav';
    const ext = MIME_TO_EXT.get(cleanMime) ?? '.wav';

    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(buffer)], { type: cleanMime }), `recording${ext}`);
    if (language) {
      form.append('language', language);
    }

    try {
      const res = await fetch(`${this.baseUrl}/transcribe`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(90_000),
      });

      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;

      if (!res.ok) {
        console.error('[VOICE ASR upstream error]', res.status, body?.error);
        throw new VoiceError(502, 'VOICE_ASR_FAILED', 'Could not transcribe voice recording right now.');
      }

      const rawLang = body?.language;
      const detectedLang: 'ar' | 'en' = rawLang === 'en' ? 'en' : 'ar';

      const drugSuggestions = Array.isArray(body?.drug_suggestions)
        ? body.drug_suggestions.filter((item): item is string => typeof item === 'string')
        : [];

      const warnings = Array.isArray(body?.warnings)
        ? body.warnings.filter((item): item is string => typeof item === 'string')
        : [];

      return {
        text: typeof body?.text === 'string' ? body.text.trim() : '',
        language: detectedLang,
        confidence: typeof body?.confidence === 'number' ? body.confidence : null,
        lowConfidence: Boolean(body?.low_confidence),
        drugSuggestions,
        durationS: typeof body?.duration_s === 'number' ? body.duration_s : null,
        warnings,
      };
    } catch (err: unknown) {
      if (err instanceof VoiceError) throw err;
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      console.error('[VOICE ASR request failed]', err instanceof Error ? err.message : String(err));
      throw new VoiceError(
        isTimeout ? 504 : 502,
        isTimeout ? 'VOICE_ASR_TIMEOUT' : 'VOICE_SERVICE_UNAVAILABLE',
        'Voice input is unavailable right now. Please try again.',
      );
    }
  }

  async synthesize(text: string, language?: 'ar' | 'en', needsInput?: NeedsInput): Promise<SynthesizeResult> {
    const payload: Record<string, unknown> = { text };
    if (language) {
      payload.language = language;
    }
    if (needsInput && needsInput.question.trim()) {
      payload.needs_input = {
        question: needsInput.question.trim(),
        options: (needsInput.options ?? []).map((o) => o.trim()).filter(Boolean),
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(35_000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.error('[VOICE TTS upstream error]', res.status, errBody);
        throw new VoiceError(502, 'VOICE_TTS_FAILED', 'Could not play audio right now.');
      }

      const audio = Buffer.from(await res.arrayBuffer());
      if (audio.length === 0) {
        throw new VoiceError(502, 'VOICE_TTS_EMPTY', 'Could not play audio right now.');
      }

      const contentType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg';
      return { audio, contentType };
    } catch (err: unknown) {
      if (err instanceof VoiceError) throw err;
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      console.error('[VOICE TTS request failed]', err instanceof Error ? err.message : String(err));
      throw new VoiceError(
        isTimeout ? 504 : 502,
        isTimeout ? 'VOICE_TTS_TIMEOUT' : 'VOICE_SERVICE_UNAVAILABLE',
        'Audio playback is unavailable right now.',
      );
    }
  }
}