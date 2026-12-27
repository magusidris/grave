<template>
    <IconifyIcon :icon="code" :height="size" :class="$props.class" />
</template>

<script setup lang="ts">
import { Icon as IconifyIcon } from '@iconify/vue';

defineProps({
    code: { type: String, default: 'fa-solid:plus' },
    size: { type: String },
    class: { type: String },
});
</script>

<style lang="scss" scoped></style>
