import { HttpException, HttpStatus } from '@nestjs/common';

export type AiErrorCode = 'AI_BUSY' | 'AI_TIMEOUT' | 'AI_CONFIGURATION' | 'AI_CATALOG_UNAVAILABLE' | 'AI_INTERRUPTED' | 'AI_UNAVAILABLE';

/** Only these public codes cross the API boundary; provider bodies and secrets never do. */
export class AiServiceError extends HttpException {
  constructor(public readonly code: AiErrorCode, public readonly stage: string) {
    super({ code, message: code === 'AI_CONFIGURATION' ? 'Gemini is not configured' : 'Gemini response unavailable' },
      code === 'AI_CONFIGURATION' ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.BAD_GATEWAY);
  }
}
