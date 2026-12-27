// Compatibility façade preserving legacy exports while delegating to the unified multi-provider engine
export { LiteraryTranslator as GeminiTranslator } from './translationEngine';
export { getProviderApiKey } from '../config/providers';
export { verifyProviderConnection, AIProviderError } from './aiProvider';

import { getProviderApiKey } from '../config/providers';

export function getApiKey(): string {
  return getProviderApiKey('google') || 'AI_BROWSER_PLACEHOLDER_KEY';
}
