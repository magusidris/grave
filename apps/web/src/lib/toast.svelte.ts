export type ToastType = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  type: ToastType;
  title: string;
  message?: string;
}

class ToastStore {
  items = $state<ToastItem[]>([]);
  #seq = 0;
  #timers = new Map<number, ReturnType<typeof setTimeout>>();

  push(type: ToastType, title: string, message?: string): number {
    const id = ++this.#seq;
    // Hindari tumpukan toast yang sama persis.
    this.items = [...this.items.filter((item) => !(item.title === title && item.message === message)), { id, type, title, message }].slice(-4);
    const ttl = type === "error" ? 7000 : 4500;
    this.#timers.set(
      id,
      setTimeout(() => this.dismiss(id), ttl),
    );
    return id;
  }

  dismiss(id: number): void {
    const timer = this.#timers.get(id);
    if (timer) clearTimeout(timer);
    this.#timers.delete(id);
    this.items = this.items.filter((item) => item.id !== id);
  }
}

export const toasts = new ToastStore();

export function toastSuccess(title: string, message?: string): void {
  toasts.push("success", title, message);
}

export function toastError(title: string, message?: string): void {
  toasts.push("error", title, message);
}

export function toastInfo(title: string, message?: string): void {
  toasts.push("info", title, message);
}
