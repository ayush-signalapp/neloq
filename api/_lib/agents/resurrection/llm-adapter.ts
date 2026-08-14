import { getDefaultProvider, getLLMProviderForWorkspace } from '../iris/llm/index.js';
import type { LLMProvider } from './rule-evaluator.js';
import { buildResurrectionSystemPrompt } from './system-prompt.js';

/**
 * Resurrection LLM Adapter
 *
 * Wraps the Iris/Atlas provider clients and adds a cached system prompt
 * for Phoenix/Ember semantic analysis.
 */
export class ResurrectionLLMAdapter implements LLMProvider {
  private irisProvider: ReturnType<typeof getLLMProviderForWorkspace>;
  private providerType: 'gemini' | 'claude';
  private static cachedSystemPrompt?: string;
  private static cachedSystemBlocks?: any[];

  constructor(workspaceId: string) {
    this.irisProvider = getLLMProviderForWorkspace(workspaceId);
    this.providerType = getDefaultProvider();
  }

  private getSystemPrompt(): string {
    if (!ResurrectionLLMAdapter.cachedSystemPrompt) {
      ResurrectionLLMAdapter.cachedSystemPrompt = buildResurrectionSystemPrompt();
    }
    return ResurrectionLLMAdapter.cachedSystemPrompt;
  }

  private getSystemBlocks(): any[] {
    if (!ResurrectionLLMAdapter.cachedSystemBlocks) {
      const systemPrompt = this.getSystemPrompt();
      ResurrectionLLMAdapter.cachedSystemBlocks = [
        { type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } },
      ];
    }
    return ResurrectionLLMAdapter.cachedSystemBlocks;
  }

  async call(prompt: string): Promise<string> {
    const provider = this.irisProvider as any;

    if (this.providerType === 'gemini') {
      if (!provider.client) {
        throw new Error('Gemini client not available for LLM calls');
      }
      const model = provider.client.getGenerativeModel({
        model: 'gemini-3-flash-preview',
        systemInstruction: this.getSystemPrompt(),
        generationConfig: {
          maxOutputTokens: 8192,
          temperature: 0.2,
          responseMimeType: 'application/json',
          thinkingConfig: {
            thinkingLevel: 'minimal',
          },
        },
      });

      const result = await model.generateContent(prompt);
      return result.response.text();
    }

    if (this.providerType === 'claude') {
      if (!provider.client) {
        throw new Error('Claude client not available for LLM calls');
      }
      const response = await provider.client.messages.create({
        model: 'claude-haiku-4-5-20250514',
        max_tokens: 2048,
        temperature: 0.2,
        system: this.getSystemBlocks(),
        messages: [{ role: 'user', content: prompt }],
      });

      const textBlock = response?.content?.find((c: any) => c.type === 'text');
      return textBlock?.text || '';
    }

    throw new Error(`LLM provider not supported for direct calls: ${this.providerType}`);
  }

  getName(): string {
    return this.providerType;
  }
}
