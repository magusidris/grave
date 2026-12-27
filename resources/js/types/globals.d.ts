import { AppPageProps } from '@/types/index';
import type { Page, Router, createHeadManager } from '@inertiajs/core';

// Extend ImportMeta interface for Vite...
declare module 'vite/client' {
    interface ImportMetaEnv {
        readonly VITE_APP_NAME: string;
        [key: string]: string | boolean | undefined;
    }

    interface ImportMeta {
        readonly env: ImportMetaEnv;
        readonly glob: <T>(pattern: string) => Record<string, () => Promise<T>>;
    }
}

declare module '@inertiajs/core' {
    interface PageProps extends InertiaPageProps, AppPageProps {}
}

declare module 'vue' {
    interface ComponentCustomProperties {
        $inertia: typeof Router;
        $page: Page;
        $headManager: ReturnType<typeof createHeadManager>;
        route: (name: string, params?: any, absolute?: boolean) => string;
        hasAnyPermission: (permissions: string[]) => boolean;
        formatNumber: (value: string | number | bigint) => string;
        formatPrice: (value: string | number | bigint) => string;
        formatPrice2: (value: string | number | bigint) => string;
        formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
        formatDateTime: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
    }
}

declare global {
    interface Window {
        route: (name: string, params?: any, absolute?: boolean) => string;
    }
}
