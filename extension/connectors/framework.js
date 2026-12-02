// Framework-safe fill for React/Vue-controlled inputs.
//
// Assigning `el.value = x` directly is reverted on the next render because the
// framework tracks the native value setter, so the form submits empty. Set
// through the prototype setter, fire the events the framework listens for, then
// read the value back: a fill that did not stick must fail loudly, not no-op.
//
// Classic script (injected before content.js) — it exposes one global map that
// the per-host connector files populate.

globalThis.GL_CONNECTORS = globalThis.GL_CONNECTORS || {};

globalThis.GL_CONNECTORS.frameworkFill = function frameworkFill(el, value) {
  const text = String(value);

  if (el.isContentEditable) {
    el.textContent = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    if ((el.textContent ?? '').trim() !== text.trim()) {
      throw new Error(`fill_not_applied:${(el.textContent ?? '').slice(0, 40)}`);
    }
    return;
  }

  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, text);
  else el.value = text;

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));

  if (String(el.value ?? '').trim() !== text.trim()) {
    throw new Error(`fill_not_applied:${String(el.value ?? '').slice(0, 40)}`);
  }
};
