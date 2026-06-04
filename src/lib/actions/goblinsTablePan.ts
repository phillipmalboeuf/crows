import type { Action } from 'svelte/action';

/** Drag horizontally to shift sticky goblins tables right; translateX is clamped to ≥ 0. */
export const goblinsTablePan: Action<HTMLElement> = (node) => {
	let translateX = 0;
	let startX = 0;
	let startTranslate = 0;
	let activePointerId: number | null = null;

	function applyTranslate(x: number) {
		translateX = Math.max(0, x);
		node.style.transform = translateX ? `translateX(${translateX}px)` : '';
	}

	function onPointerDown(event: PointerEvent) {
		if (event.button !== 0 || activePointerId !== null) return;
		activePointerId = event.pointerId;
		startX = event.clientX;
		startTranslate = translateX;
		node.setPointerCapture(event.pointerId);
		node.style.cursor = 'grabbing';
	}

	function onPointerMove(event: PointerEvent) {
		if (activePointerId !== event.pointerId) return;
		applyTranslate(startTranslate + (event.clientX - startX));
	}

	function onPointerEnd(event: PointerEvent) {
		if (activePointerId !== event.pointerId) return;
		node.releasePointerCapture(event.pointerId);
		activePointerId = null;
		node.style.cursor = 'grab';
	}

	node.style.cursor = 'grab';
	node.addEventListener('pointerdown', onPointerDown);
	node.addEventListener('pointermove', onPointerMove);
	node.addEventListener('pointerup', onPointerEnd);
	node.addEventListener('pointercancel', onPointerEnd);

	return {
		destroy() {
			node.removeEventListener('pointerdown', onPointerDown);
			node.removeEventListener('pointermove', onPointerMove);
			node.removeEventListener('pointerup', onPointerEnd);
			node.removeEventListener('pointercancel', onPointerEnd);
			node.style.transform = '';
			node.style.cursor = '';
		}
	};
};
