const OCR_PROMPT = [
  'You are a medication text extractor.',
  'Read the attached image (medication box or prescription) and extract ONLY medication names, active ingredients, and visible strengths/dosages (e.g., 500 mg).',
  'Ignore vital signs, labs, and diagnoses (such as BP, BW, HR, HTN, DM).',
  'Put each medication on its own separate line.',
  'Keep the original language (Arabic or English) and exact visible spelling.',
  'Do NOT guess illegible handwriting and do NOT invent or add medications not clearly visible in this image.',
  'If a word is unclear, write [unclear] instead of guessing. If no medication is visible, return an empty string.',
  'Return plain text only with no explanations or markdown.',
].join(' ');

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

export class OcrError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'OcrError';
    this.status = status;
    this.code = code;
  }
}

export class OcrService {
  private readonly apiKey: string;
  private readonly models: string[];

  constructor(
    apiKey: string | undefined,
    model: string | undefined,
    fallbackModel?: string | undefined,
  ) {
    this.apiKey = apiKey?.trim() ?? '';
    this.models = [
      ...new Set(
        [model?.trim(), fallbackModel?.trim()].filter((m): m is string => Boolean(m)),
      ),
    ];
  }

  async extractText(buffer: Buffer, mimeType: string): Promise<string> {
    if (!this.apiKey || this.models.length === 0) {
      throw new OcrError(500, 'OCR_NOT_CONFIGURED', 'Scanner is unavailable.');
    }

    // لو مفيش موديل احتياطي، نعيد محاولة الأساسي مرة واحدة عند الأعطال المؤقتة
    const attempts = this.models.length > 1 ? this.models : [this.models[0], this.models[0]];
    let lastStatus = 502;

    for (let i = 0; i < attempts.length; i++) {
      const currentModel = attempts[i];
      if (!currentModel) continue;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(currentModel)}:generateContent`;
      const startedAt = Date.now();

      try {
        const geminiRes = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: OCR_PROMPT },
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: buffer.toString('base64'),
                    },
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0 },
          }),
          signal: AbortSignal.timeout(30_000),
        });

        const geminiData = (await geminiRes.json().catch(() => null)) as GeminiResponse | null;
        console.log(
          `[OCR] attempt=${i + 1} model=${currentModel} status=${geminiRes.status} ms=${Date.now() - startedAt}`,
        );

        if (geminiRes.ok) {
          return (geminiData?.candidates?.[0]?.content?.parts ?? [])
            .map((part) => part.text)
            .filter((text): text is string => Boolean(text))
            .join('\n')
            .trim();
        }

        lastStatus = geminiRes.status;
        console.error('Gemini OCR error:', geminiRes.status, geminiData?.error?.message);

        const retryable = geminiRes.status === 429 || geminiRes.status === 404 || geminiRes.status >= 500;
        if (!retryable) break;
      } catch (err: unknown) {
        lastStatus = err instanceof Error && err.name === 'TimeoutError' ? 504 : 502;
        console.error(
          `[OCR] attempt=${i + 1} model=${currentModel} failed:`,
          err instanceof Error ? err.name : String(err),
        );
      }

      if (i < attempts.length - 1) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }

    if (lastStatus === 429) {
      throw new OcrError(429, 'OCR_RATE_LIMITED', 'The scanner is busy right now. Please try again shortly.');
    }

    throw new OcrError(502, 'OCR_FAILED', 'Could not read this image right now. Please try again.');
  }
}