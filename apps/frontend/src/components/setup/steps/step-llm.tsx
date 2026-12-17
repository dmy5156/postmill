'use client';

import React, { useState } from 'react';
import { StepFrame } from '@postmill-ai/frontend/components/setup/step-frame';
import { ProviderSettingsPanel } from '@postmill-ai/frontend/components/settings/shared/kit/provider-settings-panel';
import { aiDescriptor } from '@postmill-ai/frontend/components/settings/shared/kit/descriptors/ai.descriptor';
import { useT } from '@postmill-ai/react/translation/get.transation.service.client';

export function StepLlm() {
  const t = useT();
  const [adding, setAdding] = useState(false);
  return (
    <StepFrame
      title={t('setup_llm_optional_title', 'Use your own AI key')}
      subtitle={t('setup_llm_optional_hint', 'You can skip this step. Eligible workspaces use the admin provider when available. Add a personal key here or later in Settings to use your own account.')}
    >
      {adding ? (
        <ProviderSettingsPanel descriptor={aiDescriptor} hideHeader />
      ) : (
        <button type="button" onClick={() => setAdding(true)}
          className="rounded-lg border border-newTableBorder px-4 py-2 text-textColor hover:bg-newBoxHover">
          {t('setup_llm_add_key', 'Add my own key')}
        </button>
      )}
    </StepFrame>
  );
}
