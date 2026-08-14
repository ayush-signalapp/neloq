export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface LLMProviderTokens {
  input_tokens: number;
  output_tokens: number;
}

export interface LLMTokenUsage {
  gemini?: LLMProviderTokens;
  anthropic?: LLMProviderTokens;
}
