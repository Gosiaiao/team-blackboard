import { ref } from 'vue';

const toasts = ref([]);
let nextId = 1;

export function showToast(message, actionText = '', onAction = null) {
  const id = nextId++;
  const item = { id, message, actionText, onAction, leaving: false };
  toasts.value = [...toasts.value, item];

  const dismiss = () => {
    const target = toasts.value.find((t) => t.id === id);
    if (!target || target.leaving) return;
    target.leaving = true;
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id);
    }, 260);
  };

  setTimeout(dismiss, 3950);
  return dismiss;
}

export function removeToast(id) {
  toasts.value = toasts.value.filter((t) => t.id !== id);
}

export function useToast() {
  return { toasts, showToast, removeToast };
}
