<template>
    <div v-if="mq.mobile && last > 1" class="grid w-full grid-cols-[1fr_auto_1fr]">
        <Button :variant="prev !== null ? 'secondary' : 'outline'" as-child>
            <Link :href="prev !== null ? prev : '#'" class="justify-self-start">‹</Link>
        </Button>
        <div
            class="flex cursor-default items-center justify-center justify-self-center rounded-xl bg-secondary px-4 text-sm font-extrabold hover:border-none hover:outline-none"
        >
            Page {{ current }} of {{ last }}
        </div>
        <Button :variant="next !== null ? 'secondary' : 'outline'" as-child>
            <Link :href="next !== null ? next : '#'" class="btn join-item justify-self-end">›</Link>
        </Button>
    </div>
    <div v-else-if="mq.desktop && last > 1" class="join">
        <template v-for="(link, index) in links" :key="index">
            <Button v-if="link.url != null && link.active" class="rounded-none" as-child>
                <Link :href="link.url"><span v-html="link.label"></span></Link>
            </Button>
            <Button
                :class="
                    link.label.includes('Previous')
                        ? 'rounded-l-xl rounded-r-none'
                        : link.label.includes('Next')
                          ? 'rounded-l-none rounded-r-xl'
                          : 'rounded-none'
                "
                v-else-if="link.url != null && !link.active"
                variant="outline"
                as-child
            >
                <Link :href="link.url"><span v-html="link.label"></span></Link>
            </Button>
            <Button
                v-else
                :class="[
                    link.label.includes('Previous')
                        ? 'rounded-l-xl rounded-r-none'
                        : link.label.includes('Next')
                          ? 'rounded-l-none rounded-r-xl'
                          : 'rounded-none',
                    'cursor-not-allowed',
                ]"
                variant="secondary"
                as-child
            >
                <Link href="#"><span v-html="link.label"></span></Link>
            </Button>
        </template>
    </div>
</template>

<script setup lang="ts">
import { Button } from '@/components/ui/button';
import type { PaginationLink } from '@/types';
import { Link } from '@inertiajs/vue3';
import { useMq } from 'vue3-mq';

const mq = useMq() as unknown as Record<string, boolean>;

withDefaults(
    defineProps<{
        links?: PaginationLink[];
        align?: string;
        prev?: string | null;
        next?: string | null;
        current?: number;
        last?: number;
        size?: string;
    }>(),
    {
        links: () => [],
        align: '',
        prev: null,
        next: null,
        current: 1,
        last: 1,
        size: 'btn-sm xl:btn-md',
    },
);
</script>

<style lang="scss" scoped>
.join-item {
    @apply rounded-none;
}
</style>
