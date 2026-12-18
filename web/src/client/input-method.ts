// NOTE: A Japanese IME takes Enter, arrow keys, and Escape while it converts, so a field that claims those keys
// must leave the ones of a composition alone. `isComposing` alone misses the keydown that ends one in Safari, where
// `compositionend` comes first, but `keyCode` is 229 for any keydown that an IME handled.
const IME_PROCESSED_KEY_CODE = 229;

export function belongsToInputMethod(event: { isComposing: boolean; keyCode: number }): boolean {
	return event.isComposing || event.keyCode === IME_PROCESSED_KEY_CODE;
}
