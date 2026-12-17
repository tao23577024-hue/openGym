/* Zhipu GLM Chat Completions API (the v4 base in providers.js). */
import { httpAdapter } from './http.js';
import { chatCompletionsSpec } from './openai.js';

export const zhipuSpec = chatCompletionsSpec('zhipu', { maxTokensField: 'max_tokens' });
export default httpAdapter(zhipuSpec);
