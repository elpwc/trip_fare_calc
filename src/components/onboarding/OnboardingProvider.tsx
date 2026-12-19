'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/src/utils/auth-provider';
import { usePreferences } from '@/src/utils/preferences-provider';
import OnboardingBubble from '@/src/components/onboarding/OnboardingBubble';
import { resolveOnboardingTarget } from '@/src/utils/onboarding/resolve-target';
import {
	ONBOARDING_CHANGED_EVENT,
	ONBOARDING_FRIEND_ADDED_EVENT,
	ONBOARDING_TRIP_CREATED_EVENT,
	completeOnboarding,
	getOnboardingStatus,
	setOnboardingStep,
	skipOnboarding,
	type OnboardingStep,
	type OnboardingStatus,
	restartOnboarding as restartOnboardingStorage,
} from '@/src/utils/onboarding/storage';

type OnboardingContextValue = {
	status: OnboardingStatus;
	restartOnboarding: () => void;
	skipOnboardingGuide: () => void;
};

const OnboardingContext = createContext<OnboardingContextValue | undefined>(undefined);

const TOTAL_STEPS = 4;

function subscribeStatus(refresh: () => void) {
	window.addEventListener(ONBOARDING_CHANGED_EVENT, refresh);
	return () => window.removeEventListener(ONBOARDING_CHANGED_EVENT, refresh);
}

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
	const pathname = usePathname();
	const { user } = useAuth();
	const { t } = usePreferences();
	const userId = user?.id;
	const status = useSyncExternalStore<OnboardingStatus>(subscribeStatus, () => getOnboardingStatus(userId), () => 'inactive');

	const advanceTo = useCallback(
		(step: OnboardingStep) => {
			if (!userId) return;
			setOnboardingStep(userId, step);
		},
		[userId],
	);

	useEffect(() => {
		if (!userId || typeof status !== 'number') return;

		const handleFriendAdded = () => {
			if (status === 1) advanceTo(2);
		};
		const handleTripCreated = () => {
			if (status === 2) advanceTo(3);
		};

		window.addEventListener(ONBOARDING_FRIEND_ADDED_EVENT, handleFriendAdded);
		window.addEventListener(ONBOARDING_TRIP_CREATED_EVENT, handleTripCreated);
		return () => {
			window.removeEventListener(ONBOARDING_FRIEND_ADDED_EVENT, handleFriendAdded);
			window.removeEventListener(ONBOARDING_TRIP_CREATED_EVENT, handleTripCreated);
		};
	}, [status, userId, advanceTo]);

	useEffect(() => {
		if (!userId || status !== 3) return;
		if (pathname?.startsWith('/bills/new')) {
			advanceTo(4);
		}
	}, [pathname, status, userId, advanceTo]);

	useEffect(() => {
		if (!userId || status !== 4) return;
		if (pathname === '/settle') {
			completeOnboarding(userId);
		}
	}, [pathname, status, userId]);

	const restartOnboarding = useCallback(() => {
		if (!userId) return;
		restartOnboardingStorage(userId);
	}, [userId]);

	const skipOnboardingGuide = useCallback(() => {
		if (!userId) return;
		skipOnboarding(userId);
	}, [userId]);

	const skipCurrentStep = useCallback(() => {
		if (!userId || typeof status !== 'number') return;
		if (status >= TOTAL_STEPS) {
			completeOnboarding(userId);
			return;
		}
		advanceTo((status + 1) as OnboardingStep);
	}, [userId, status, advanceTo]);

	const contextValue = useMemo(
		() => ({
			status,
			restartOnboarding,
			skipOnboardingGuide,
		}),
		[status, restartOnboarding, skipOnboardingGuide],
	);

	const activeStep = typeof status === 'number' ? status : null;
	const target = activeStep ? resolveOnboardingTarget(activeStep, pathname) : null;

	return (
		<OnboardingContext.Provider value={contextValue}>
			{children}
			{user && activeStep && target ? (
				<OnboardingBubble
					targetId={target.targetId}
					message={t(target.messageKey)}
					step={activeStep}
					totalSteps={TOTAL_STEPS}
					placement={target.placement}
					onSkipStep={skipCurrentStep}
					onSkipAll={skipOnboardingGuide}
				/>
			) : null}
		</OnboardingContext.Provider>
	);
}

export function useOnboardingOptional() {
	return useContext(OnboardingContext);
}

export function useOnboarding() {
	const context = useContext(OnboardingContext);
	if (!context) {
		throw new Error('useOnboarding must be used within OnboardingProvider');
	}
	return context;
}
