<template>
    <div class="dropzone-wrapper" :style="newValue ? `background-image: url(${newValue});` : ''">
        <div class="flex flex-row items-center justify-center space-x-3 p-3">
            <template v-if="!newValue">
                <Icon code="fa6-solid:upload" size="16" />
                <p class="text-sm md:text-lg" v-text="placeholder" />
            </template>
        </div>
        <input ref="input" type="file" @change="(e) => handleFileChange(e)" name="img_logo" class="dropzone" />
    </div>
</template>

<script setup lang="ts">
import Icon from '@/components/Icon.vue';
import { ref } from 'vue';

const props = withDefaults(
    defineProps<{
        placeholder?: string;
        current?: string | null;
    }>(),
    {
        placeholder: 'Choose an image file or drag it here.',
        current: null,
    },
);

const emit = defineEmits<{
    (e: 'update:modelValue', value: File | string): void;
}>();

const newValue = ref<string | null>(props.current);
const notImage = ref<RegExpMatchArray | null>(null);

function handleFileChange(e: Event) {
    const target = e.target as HTMLInputElement;
    const image = target.files?.[0];
    const reader = new FileReader();

    if (image) {
        notImage.value = image.type.match('image.*');

        // check fileType
        if (!notImage.value) {
            // if fileType not allowed, then clear value and set null
            target.value = '';

            // set state "newValue" to null
            newValue.value = null;
            emit('update:modelValue', '');
        } else {
            reader.readAsDataURL(image);

            reader.onload = (ext) => {
                newValue.value = typeof ext.target?.result === 'string' ? ext.target.result : null;
                emit('update:modelValue', image);
            };
        }
    }
}
</script>

<style></style>
