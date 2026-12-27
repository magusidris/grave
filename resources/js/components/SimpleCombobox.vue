<script setup lang="ts">
import Icon from '@/components/Icon.vue';
import type { SelectOption } from '@/types';
import { Combobox, ComboboxButton, ComboboxInput, ComboboxOption, ComboboxOptions } from '@headlessui/vue';
import { computed, ref } from 'vue';

const props = withDefaults(
    defineProps<{
        modelValue?: SelectOption | string | null;
        title?: string;
        placeholder?: string;
        datas?: SelectOption[];
        isRequired?: boolean;
        id?: string;
        selected?: SelectOption | null;
    }>(),
    {
        modelValue: null,
        title: '',
        placeholder: 'Search for a person',
        datas: () => [],
        isRequired: false,
        id: '',
        selected: null,
    },
);

const emit = defineEmits<{
    (e: 'update:modelValue', payload: SelectOption | null): void;
    (e: 'change', payload: SelectOption | null): void;
}>();

const query = ref('');
const selectedPerson = ref<SelectOption | null>(typeof props.modelValue === 'object' ? props.modelValue : null);
const filteredPeople = computed(() =>
    query.value === ''
        ? props.datas
        : props.datas.filter((person) => {
              return person.name.toLowerCase().includes(query.value.toLowerCase());
          }),
);

function updateHandler(e: SelectOption | null) {
    emit('update:modelValue', e);
    emit('change', e);
}

const displayValue = (person: unknown) => (person as SelectOption | null)?.name ?? '';
</script>

<template>
    <Combobox as="div" v-model="selectedPerson" @update:model-value="(val) => updateHandler(val as SelectOption | null)">
        <div class="relative mt-1">
            <ComboboxInput
                :id="id"
                :placeholder="placeholder"
                class="bg-base-100 h-9 w-full rounded-lg border-0 py-1.5 pr-10 pl-3 text-primary capitalize shadow-sm ring-1 ring-gray-300 ring-inset placeholder:text-gray-400 focus:ring-2 focus:ring-primary focus:ring-inset focus-visible:outline-none sm:text-sm sm:leading-6"
                :display-value="displayValue"
            />
            <ComboboxButton class="absolute inset-y-0 right-0 flex items-center rounded-r-md px-2 focus:outline-none">
                <Icon code="heroicons:chevron-up-down" size="12" class="h-5 w-5 text-gray-400" aria-hidden="true" />
            </ComboboxButton>

            <ComboboxOptions
                v-if="filteredPeople.length > 0"
                class="ring-opacity-5 absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md bg-white py-0 text-base shadow-lg ring-1 ring-primary focus:outline-none sm:text-sm"
            >
                <ComboboxOption v-for="person in filteredPeople" :key="person.id" :value="person" as="template" v-slot="{ active, selected }">
                    <li
                        :class="[
                            'relative cursor-default py-2 pr-9 pl-3 select-none',
                            active ? 'text-primary-content bg-secondary' : 'text-gray-900',
                        ]"
                    >
                        <span :class="['block truncate capitalize', selected && 'font-semibold']">
                            {{ person.name }}
                        </span>
                        <span
                            v-if="selected"
                            :class="['absolute inset-y-0 right-0 flex items-center pr-4', active ? 'text-primary-content' : 'text-primary']"
                        >
                            <Icon code="heroicons:check-solid" class="h-5 w-5" aria-hidden="true" />
                        </span>
                    </li>
                </ComboboxOption>
            </ComboboxOptions>
        </div>
    </Combobox>
</template>

<style scoped lang="scss"></style>
