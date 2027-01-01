<script>
	// Renders a screen with the vendored pixel-exact renderer (screenrender.js),
	// exactly as the 52x32 panel draws it. 1 canvas pixel = 1 panel LED.
	import '$lib/render/screenrender.js';

	let { scr = '', values = {}, now = Date.now(), scale = 4, label = 'Screen preview' } = $props();

	/** @type {HTMLCanvasElement | undefined} */
	let canvas = $state();
	let errorText = $state('');

	$effect(() => {
		const SR = /** @type {any} */ (globalThis).ScreenRender;
		if (!SR || !canvas) return;
		const parsed = SR.parse(scr || '', 'Preview');
		errorText = parsed.errors?.length ? parsed.errors[0].msg : '';
		const typed = {};
		const nowSec = now / 1000;
		SR.applyMessage(typed, values || {}, nowSec);
		const rgb = SR.render(parsed, { values: typed, now: nowSec });
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const img = ctx.createImageData(SR.W, SR.H);
		for (let i = 0, j = 0; i < SR.W * SR.H; i++) {
			img.data[j++] = rgb[i * 3];
			img.data[j++] = rgb[i * 3 + 1];
			img.data[j++] = rgb[i * 3 + 2];
			img.data[j++] = 255;
		}
		ctx.putImageData(img, 0, 0);
	});
</script>

<div class="preview-frame" style:--scale={scale} title={errorText || label}>
	<canvas bind:this={canvas} width="52" height="32" aria-label={label}></canvas>
</div>

<style>
	.preview-frame {
		display: inline-block;
		line-height: 0;
		border-radius: 4px;
		background: #000;
		border: 1px solid var(--line-strong);
		box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.6);
		overflow: hidden;
	}
	canvas {
		display: block;
		width: calc(52px * var(--scale, 4));
		height: calc(32px * var(--scale, 4));
		image-rendering: pixelated;
		image-rendering: crisp-edges;
	}
</style>
