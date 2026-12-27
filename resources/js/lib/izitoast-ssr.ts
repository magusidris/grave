/**
 * Stub iziToast untuk build SSR. Library aslinya mengakses `document` saat
 * dimuat sehingga menjatuhkan server SSR; toast hanya dibutuhkan di browser.
 */
const noop = (): void => {};

export default {
    show: noop,
    info: noop,
    success: noop,
    warning: noop,
    error: noop,
    question: noop,
    progress: noop,
    destroy: noop,
    hide: noop,
    settings: noop,
    children: {},
};
