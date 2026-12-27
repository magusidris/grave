<script setup lang="ts">
import { Button } from '@/components/ui/button';
import {
    Combobox,
    ComboboxAnchor,
    ComboboxEmpty,
    ComboboxGroup,
    ComboboxInput,
    ComboboxItem,
    ComboboxItemIndicator,
    ComboboxList,
    ComboboxTrigger,
} from '@/components/ui/combobox';
import { cn } from '@/lib/utils';
import type { SelectOption } from '@/types';
import { Check, ChevronsUpDown, Search } from 'lucide-vue-next';
import { computed } from 'vue';

const props = withDefaults(
    defineProps<{
        items: SelectOption[];
        modelValue?: SelectOption | string | number | null;
        class?: string;
        placeholder?: string;
    }>(),
    {
        modelValue: null,
        placeholder: 'Select',
    },
);

const emits = defineEmits<{
    (e: 'update:modelValue', payload: SelectOption | string | number | null): void;
}>();

const model = computed({
    get: () => props.modelValue,
    set: (value) => emits('update:modelValue', value),
});

const selectedLabel = computed(() => {
    const value = model.value;
    if (value !== null && typeof value === 'object' && 'name' in value) {
        return value.name;
    }

    return props.placeholder;
});
</script>

<template>
    <Combobox v-model="model" by="name">
        <ComboboxAnchor as-child>
            <ComboboxTrigger as-child>
                <Button variant="outline" class="justify-between" :class="props.class">
                    {{ selectedLabel }}

                    <ChevronsUpDown class="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
            </ComboboxTrigger>
        </ComboboxAnchor>

        <ComboboxList class="w-[25rem]">
            <div class="relative items-center">
                <ComboboxInput class="h-10 rounded-none border-0 border-b pl-1 focus-visible:ring-0" :placeholder="`${props.placeholder}...`" />
                <span class="absolute inset-y-0 start-0 flex items-center justify-center px-3">
                    <Search class="size-4 text-muted-foreground" />
                </span>
            </div>

            <ComboboxEmpty> No framework found. </ComboboxEmpty>

            <ComboboxGroup>
                <ComboboxItem v-for="item in props.items" :key="item.id" :value="item">
                    {{ item.name }}

                    <ComboboxItemIndicator>
                        <Check :class="cn('ml-auto h-4 w-4')" />
                    </ComboboxItemIndicator>
                </ComboboxItem>
            </ComboboxGroup>
        </ComboboxList>
    </Combobox>
</template>

<style scoped></style>
