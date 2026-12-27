import type { LucideIcon } from 'lucide-vue-next';
import type { Config } from 'ziggy-js';

export interface Auth {
    user: User;
    permissions: Record<string, boolean>;
}

export interface BreadcrumbItem {
    title: string;
    href: string;
}

export interface NavItem {
    title: string;
    href: string;
    icon?: LucideIcon;
    isActive?: boolean;
    items?: {
        title: string;
        href: string;
        icon?: LucideIcon;
        isActive?: boolean;
    }[];
}

export type PaginationLink = {
    url: string | null;
    label: string;
    active: boolean;
};

export interface Paginator<T> {
    current_page: number;
    data: T[];
    first_page_url: string;
    from: number | null;
    last_page: number;
    last_page_url: string;
    links: PaginationLink[];
    next_page_url: string | null;
    path: string;
    per_page: number;
    prev_page_url: string | null;
    to: number | null;
    total: number;
}

export interface SelectOption {
    id: number | string;
    name: string;
    description?: string | null;
}

export interface Province {
    id: number;
    name: string;
    created_at: DateTime;
    updated_at: DateTime;
}

export interface City {
    id: number;
    province_id: number;
    province: string;
    type: string | null;
    name: string;
    created_at: DateTime;
    updated_at: DateTime;
}

export interface Subdistrict {
    id: number;
    city_id: number;
    city: string;
    type?: string | null;
    province?: string | null;
    name: string;
    created_at: DateTime;
    updated_at: DateTime;
}

export interface Site {
    id: number;
    name: string;
    description: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
    facebook: string | null;
    instagram: string | null;
    created_at: string;
    updated_at: string;
}

export interface Cluster {
    id: number;
    site_id: number;
    site?: Site | null;
    name: string;
    description: string | null;
    sequence?: number;
    created_at: string;
    updated_at: string;
}

export interface Block {
    id: number;
    cluster_id: number;
    cluster?: Cluster | null;
    name: string;
    description: string | null;
    sequence?: number;
    created_at: string;
    updated_at: string;
}

export interface Type {
    id: number;
    name: string;
    width: number;
    height: number;
    price: number;
    description: string | null;
    created_at: string;
    updated_at: string;
}

export interface Grave {
    id: number;
    site_id: number;
    cluster_id: number;
    block_id: number;
    type_id: number;
    cluster?: Cluster | null;
    block?: Block | null;
    type?: Type | null;
    number: number | null;
    sequence: number | null;
    code: string;
    status?: 'available' | 'reserved' | 'sold' | string;
    is_available: boolean;
    is_occupied: boolean;
    is_fully_paid: boolean;
    description: string | null;
    created_at: string;
    updated_at: string;
}

export type AppPageProps<T extends Record<string, unknown> = Record<string, unknown>> = T & {
    name: string;
    quote: { message: string; author: string };
    auth: Auth;
    ziggy: Config & { location: string };
    sidebarOpen: boolean;
};

export interface Title {
    id: number;
    name: string;
    gender?: string | null;
    description: string | null;
    created_at: string;
    updated_at: string;
}

export interface Identity {
    id: number;
    name: string;
    description: string | null;
    created_at: string;
    updated_at: string;
}

export interface Relationship {
    id: number;
    name: string;
    description: string | null;
    created_at: string;
    updated_at: string;
}

export interface Payment {
    id: number;
    name: string;
    created_at: string;
    updated_at: string;
}

export interface Permission {
    id: number;
    name: string;
    guard_name?: string;
}

export interface Role {
    id: number;
    name: string;
    guard_name?: string;
    permissions?: Permission[];
    created_at?: string;
    updated_at?: string;
}

export interface Customer {
    id: number;
    photo?: string | null;
    title_id: number;
    title?: Title | null;
    name: string;
    email: string;
    phone: string;
    identity_photo?: string | null;
    identity_type_id?: number | null;
    identity_type?: Identity | null;
    identity_number?: string | null;
    province_id?: number | null;
    city_id?: number | null;
    subdistrict_id?: number | null;
    address?: string | null;
    created_at: string;
    updated_at: string;
}

export interface User {
    id: number;
    photo?: string | null;
    title_id?: number | null;
    title?: Title | null;
    name: string;
    email: string;
    phone?: string | null;
    avatar?: string | null;
    roles?: Role[];
    email_verified_at: string | null;
    created_at: string;
    updated_at: string;
}

export type BreadcrumbItemType = BreadcrumbItem;
