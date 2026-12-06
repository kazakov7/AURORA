import { Injectable, ServiceUnavailableException, BadGatewayException } from '@nestjs/common';

export type AiMessage = { role: 'user' | 'assistant'; text: string };
export interface AiProvider { reply(history: AiMessage[]): Promise<string>; }

@Injectable()
export class MockAiProvider implements AiProvider {
  async reply(history: AiMessage[]): Promise<string> {
    return 'Aurora AI — Mock mode. Request received: ' + history[history.length - 1].text;
  }
}

@Injectable()
export class GeminiProvider implements AiProvider {
  async reply(history: AiMessage[]): Promise<string> {
    const key = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL;
    if (!key || !model || !/^[a-zA-Z0-9._-]+$/.test(model))
      throw new ServiceUnavailableException('Gemini is not configured');
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are Aurora AI, a travel assistant. Respond in the user language, including Uzbek, Korean and English. Never invent Aurora listings, prices or availability. Explain that live booking data is not connected. Do not claim to perform bookings or payments.' }] },
          contents: history.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
          generationConfig: { maxOutputTokens: 2048 },
        }),
      });
      if (!response.ok) throw new Error('Upstream error');
      const data = await response.json();
      const answer = data.candidates?.[0]?.content?.parts?.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || '').join('');
      if (!answer) throw new Error('Empty response');
      return answer;
    } catch { throw new BadGatewayException('Gemini response unavailable'); }
  }
}
