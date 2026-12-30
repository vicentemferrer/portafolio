/// <reference path="../.astro/types.d.ts" />

declare namespace App {
	interface Locals {
		adminUser?: {
			id: number;
			email: string;
		} | null;
		csrfToken?: string;
		newInquiriesCount?: number;
		locale?: import('./i18n/config').Locale;
	}
}
