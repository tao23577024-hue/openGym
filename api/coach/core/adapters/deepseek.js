/* DeepSeek Chat Completions API. */
import { httpAdapter } from './http.js';
import { chatCompletionsSpec } from './openai.js';

export const deepseekSpec = chatCompletionsSpec('deepseek', { maxTokensField: 'max_tokens' });
export default httpAdapter(deepseekSpec);
