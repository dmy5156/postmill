'use client';

import { brand } from '@postmill-ai/helpers/brand';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '@postmill-ai/frontend/components/layout/user.context';
import { useSWRConfig } from 'swr';
import { useFetch } from '@postmill-ai/helpers/utils/custom.fetch';
import { usePermissions } from '@postmill-ai/frontend/components/layout/use-permissions';
import { useT } from '@postmill-ai/react/translation/get.transation.service.client';
import { Button } from '@postmill-ai/react/form/button';
import { SetupStepper } from '@postmill-ai/frontend/components/setup/setup-stepper';
import { StepImport } from '@postmill-ai/frontend/components/setup/steps/step-import';
import { StepLlm } from '@postmill-ai/frontend/components/setup/steps/step-llm';
import { StepAiMedia } from '@postmill-ai/frontend/components/setup/steps/step-ai-media';
import { StepChannels } from '@postmill-ai/frontend/components/setup/steps/step-channels';
import { StepContentPacks } from '@postmill-ai/frontend/components/setup/steps/step-content-packs';
import { StepStorage } from '@postmill-ai/frontend/components/setup/steps/step-storage';
import { StepShortlinks } from '@postmill-ai/frontend/components/setup/steps/step-shortlinks';
import { StepVpn } from '@postmill-ai/frontend/components/setup/steps/step-vpn';

export function SetupWizard() {
  const t = useT();
  const fetch = useFetch();
  const router = useRouter();
  const { mutate: globalMutate } = useSWRConfig();

  const user = useUser();
  const locked = !!user?.saasMode && !user.paidCoverage;
  const permissions = usePermissions();
  const canCompleteSetup = permissions.hasPermission('settings', 'update');
  useEffect(() => {
    if (user?.setupCompleted || (permissions.isLoaded && !canCompleteSetup)) {
      router.replace('/dashboard');
    }
  }, [permissions.isLoaded, canCompleteSetup, router, user?.setupCompleted]);

  const steps = useMemo(
    () => [
      { component: StepImport, id: 'import', label: t('setup_step_import', 'Import') },
      { component: StepLlm, id: 'llm', label: t('setup_step_llm', 'LLM') },
      { component: StepAiMedia, id: 'ai-media', label: t('setup_step_ai_media', 'AI Media') },
      { component: StepChannels, id: 'channels', label: t('setup_step_channels', 'Channels') },
      { component: StepContentPacks, id: 'content-packs', label: t('setup_step_content_packs', 'Content Packs') },
      { component: StepStorage, id: 'storage', label: t('setup_step_storage', 'Storage') },
      { component: StepShortlinks, id: 'shortlinks', label: t('setup_step_shortlinks', 'Shortlinks') },
      { component: StepVpn, id: 'vpn', label: t('setup_step_vpn', 'VPN') },
    ].filter(step => !locked || !['llm', 'ai-media'].includes(step.id)),
    [t, locked]
  );

  // Restore the active step after an OAuth full-page round-trip (connecting a channel or an
  // OAuth short-link provider navigates the tab out to the provider and back; the gate then
  // returns the still-incomplete user to /setup, remounting this wizard). sessionStorage
  // survives same-tab navigation, so we resume on the step the user left instead of step 0.
  const [currentStep, setCurrentStep] = useState<number>(() => {
    if (typeof window === 'undefined') return 0;
    const saved = window.sessionStorage.getItem('setup:step');
    const n = saved ? parseInt(saved, 10) : 0;
    return Number.isInteger(n) && n >= 0 && n < steps.length ? n : 0;
  });
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());
  const [skippedSteps, setSkippedSteps] = useState<Set<number>>(new Set());
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  // Persist the active step so it survives an OAuth round-trip / gate remount (see above).
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('setup:step', String(currentStep));
    }
  }, [currentStep]);

  const index = Math.min(currentStep, steps.length - 1);
  const isLastStep = index === steps.length - 1;
  const canFinish = canCompleteSetup && !user?.setupCompleted;

  const handleNext = useCallback(() => {
    setCompletedSteps((prev) => new Set(prev).add(currentStep));
    setCurrentStep((s) => Math.min(s + 1, steps.length - 1));
  }, [currentStep, steps.length]);

  const handleSkip = useCallback(() => {
    setSkippedSteps((prev) => new Set(prev).add(currentStep));
    setCompletedSteps((prev) => new Set(prev).add(currentStep));
    setCurrentStep((s) => Math.min(s + 1, steps.length - 1));
  }, [currentStep, steps.length]);

  const handleBack = useCallback(() => {
    setCurrentStep((s) => Math.max(s - 1, 0));
  }, []);

  const handleStepClick = useCallback((index: number) => {
    setCurrentStep(index);
  }, []);

  const finishSetup = useCallback(async () => {
    if (!canFinish) return;
    setFinishing(true);
    setFinishError(null);
    try {
      const res = await fetch('/settings/setup/complete', { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || t('setup_complete_failed', 'Could not complete setup. Please try again — if it keeps failing, contact support.'));
      }
      // CRITICAL: update the /user/self cache BEFORE navigating, otherwise the
      // LayoutComponent gate on /dashboard sees the stale setupCompleted:false
      // and bounces the user back to /setup.
      await globalMutate(
        '/user/self',
        (prev: any) => (prev ? { ...prev, setupCompleted: true } : prev),
        { revalidate: true }
      );
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem('setup:step');
      }
      router.replace('/dashboard');
    } catch (err) {
      setFinishing(false);
      setFinishError(
        err instanceof Error ? err.message : t('setup_complete_failed', 'Could not complete setup. Please try again — if it keeps failing, contact support.')
      );
    }
  }, [canFinish, fetch, globalMutate, router, t]);

  if (!canFinish) return null;
  const ActiveStepComponent = steps[index].component;

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 px-[24px] pt-[20px] pb-[16px] border-b border-newBorder">
        <h1 className="text-[22px] font-[700] text-btnPrimary">
          {t('setup_title', "Welcome — let's set up your workspace")}
        </h1>
        <p className="text-[13px] text-newTableText mt-[6px] max-w-[720px] leading-[1.5]">
          {t('setup_optional_intro', 'Every step is optional. Finish now or connect your tools later in Settings.')}
        </p>
      </div>

      <SetupStepper
        steps={steps}
        currentStep={index}
        completedSteps={completedSteps}
        skippedSteps={skippedSteps}
        onStepClick={handleStepClick}
      />

      <div className="flex-1 min-h-0 overflow-hidden">
        <ActiveStepComponent />
      </div>

      {finishError && (
        <div className="shrink-0 px-[24px] py-[8px] bg-red-500/10 border-t border-red-500/20 text-red-500 text-[13px]">
          {finishError}
        </div>
      )}

      <div className="shrink-0 h-[64px] px-[24px] border-t border-newBorder flex items-center justify-between bg-primary">
        <div className="flex items-center gap-[20px]">
          <Button
            type="button"
            onClick={handleBack}
            disabled={currentStep === 0}
            className="bg-transparent! border border-newTableBorder text-textColor"
          >
            {t('back', 'Back')}
          </Button>
          <div className="flex items-center gap-[16px] text-[12px]">
            <a
              href={brand.docs + '/user-guide/first-run-setup'}
              target="_blank"
              rel="noopener noreferrer"
              className="text-btnPrimaryAccent hover:underline"
            >
              {t('setup_help_guide', 'Need help? Read the setup guide')} ↗
            </a>
            <a
              href={'mailto:' + brand.support}
              className="text-btnPrimaryAccent hover:underline"
            >
              {t('setup_help_support', 'Contact support')}
            </a>
          </div>
        </div>

        <div className="flex items-center gap-[12px]">
          {!isLastStep && (
            <Button
              type="button"
              onClick={handleSkip}
              className="bg-transparent! border border-newTableBorder text-textColor"
            >
              {t('skip', 'Skip')}
            </Button>
          )}

          {canFinish && (
            <Button
              type="button"
              onClick={finishSetup}
              disabled={finishing}
              className="bg-btnPrimary text-white"
            >
              {finishing
                ? t('finishing', 'Finishing...')
                : t('finish_setup', 'Finish setup')}
            </Button>
          )}

          {!isLastStep && (
            <Button
              type="button"
              onClick={handleNext}
              disabled={finishing}
              className="bg-btnPrimary text-white"
            >
              {t('next', 'Next')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
