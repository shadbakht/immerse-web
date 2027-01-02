'use client';

// Home's AI recap on/off — the counterpart to mobile's src/contexts/AiRecapContext.tsx.
// On until turned off; off brings back the three tiles (Compilations, Notes, X-Refs),
// and nothing read is recorded.
import { createAccountSwitch } from './accountSwitch';

export const { useSwitch: useAiRecap } = createAccountSwitch({
  storageKey: 'immerse_ai_recap', changedEvent: 'ai-recap-changed', column: 'ai_recap_enabled', fallback: true,
});
