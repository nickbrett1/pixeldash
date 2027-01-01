<script>
	// Renders a screen with the vendored pixel-exact renderer (screenrender.js),
	// exactly as the 52x32 panel draws it. 1 canvas pixel = 1 panel LED.
	// Clock/animation screens instead play the real .anim frames fetched from
	// pixel2mqtt (with the panel's clock overlay for clock scenes).
	import '$lib/render/screenrender.js';
	import { decodePreview, frameAt, parsePxi } from '$lib/render/anim.js';

	let {
		scr = '',
		values = {},
		now = Date.now(),
		scale = 4,
		label = 'Screen preview',
		animation = null,
		clock = false
	} = $props();

	/** @type {HTMLCanvasElement | undefined} */
	let canvas = $state();
	let errorText = $state('');
	/** @type {ReturnType<typeof decodePreview>} */
	let anim = $state(null);
	/** Parsed icons in ctx.icons shape, keyed by icon name. @type {Record<string, any>} */
	let icons = $state({});

	/** @type {Map<string, any>} */
	const iconCache = new Map();
	/** @type {Set<string>} */
	const iconPending = new Set();

	/** @type {Map<string, Uint8Array>} */
	const clockMasks = new Map();

	/**
	 * Icon names referenced by a parsed screen, resolving value=/map= and
	 * {template} names with the current values.
	 * @param {any} SR @param {any} parsed @param {any} typed @param {number} nowSec
	 * @returns {string[]}
	 */
	function collectIconNames(SR, parsed, typed, nowSec) {
		const names = new Set();
		for (const e of parsed.elements || []) {
			if (e.type !== 'icon') continue;
			let name = '';
			if (e.value) {
				const vs = (SR.formatText(`{${e.value}}`, { values: typed, now: nowSec }).text || '').trim();
				if (e.map) {
					let def = null;
					for (const it of String(e.map).split(',')) {
						if (!it) continue;
						const k = it.indexOf(':');
						if (k < 0) continue;
						if (it.slice(0, k) === '*') def = it.slice(k + 1);
						else if (it.slice(0, k).toLowerCase() === vs.toLowerCase()) { name = it.slice(k + 1); break; }
					}
					if (!name && def !== null) name = def;
				} else name = vs;
			} else if (e.icon) {
				name = e.icon.includes('{')
					? SR.formatText(e.icon, { values: typed, now: nowSec }).text || ''
					: e.icon;
			}
			name = name.trim();
			if (!name || name.startsWith('@')) continue;
			names.add(name);
		}
		return [...names];
	}

	function loadIcons(names) {
		for (const name of names) {
			if (iconCache.has(name) || iconPending.has(name)) continue;
			iconPending.add(name);
			fetch(`/api/icons/${encodeURIComponent(name)}`)
				.then((res) => (res.ok ? res.arrayBuffer() : null))
				.then((buf) => {
					if (!buf) return;
					const ic = parsePxi(new Uint8Array(buf));
					if (!ic) return;
					iconCache.set(name, ic);
					icons = { ...icons, [name]: ic };
				})
				.catch(() => {})
				.finally(() => iconPending.delete(name));
		}
	}

	$effect(() => {
		const name = animation;
		anim = null;
		if (!name) return;
		let cancelled = false;
		fetch(`/api/animations/${encodeURIComponent(name)}`)
			.then((res) => (res.ok ? res.arrayBuffer() : null))
			.then((buf) => {
				if (cancelled || !buf) return;
				anim = decodePreview(new Uint8Array(buf));
			})
			.catch(() => {
				// keep the PXS1 placeholder screen when the anim can't be fetched
			});
		return () => {
			cancelled = true;
		};
	});

	// Fallback: draw the PXS1 preview screen.
	$effect(() => {
		const SR = /** @type {any} */ (globalThis).ScreenRender;
		if (!SR || !canvas || anim) return;
		const parsed = SR.parse(scr || '', 'Preview');
		errorText = parsed.errors?.length ? parsed.errors[0].msg : '';
		const typed = {};
		const nowSec = now / 1000;
		SR.applyMessage(typed, values || {}, nowSec);
		loadIcons(collectIconNames(SR, parsed, typed, nowSec));
		const rgb = SR.render(parsed, { values: typed, now: nowSec, icons });
		drawRgb(SR, rgb);
	});

	// Real animation: play the .anim frames and, for clock scenes, overlay the
	// time the way pixeld's clock_overlay does (5x7 font, black halo, blinking colon).
	$effect(() => {
		const SR = /** @type {any} */ (globalThis).ScreenRender;
		if (!SR || !canvas || !anim) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		const running = anim;
		const img = ctx.createImageData(SR.W, SR.H);
		const start = performance.now();
		let raf = 0;
		const draw = () => {
			const frame = frameAt(running, performance.now() - start);
			for (let i = 0, j = 0; i < SR.W * SR.H; i++) {
				img.data[j++] = frame.rgb[i * 3];
				img.data[j++] = frame.rgb[i * 3 + 1];
				img.data[j++] = frame.rgb[i * 3 + 2];
				img.data[j++] = 255;
			}
			if (clock && running.clock) {
				applyClockOverlay(SR, img, running.clock.cx, running.clock.cy, Date.now());
			}
			ctx.putImageData(img, 0, 0);
			raf = requestAnimationFrame(draw);
		};
		draw();
		return () => cancelAnimationFrame(raf);
	});

	/**
	 * @param {any} SR
	 * @param {Uint8ClampedArray | Uint8Array} rgb
	 */
	function drawRgb(SR, rgb) {
		const ctx = canvas?.getContext('2d');
		if (!ctx) return;
		const img = ctx.createImageData(SR.W, SR.H);
		for (let i = 0, j = 0; i < SR.W * SR.H; i++) {
			img.data[j++] = rgb[i * 3];
			img.data[j++] = rgb[i * 3 + 1];
			img.data[j++] = rgb[i * 3 + 2];
			img.data[j++] = 255;
		}
		ctx.putImageData(img, 0, 0);
	}

	/**
	 * Glyph mask for a time string drawn at (x0, y0) in the small 5x7 font.
	 * @param {any} SR
	 * @param {string} str
	 * @param {number} x0
	 * @param {number} y0
	 * @returns {Uint8Array}
	 */
	function clockMask(SR, str, x0, y0) {
		const key = `${str}|${x0}|${y0}`;
		const hit = clockMasks.get(key);
		if (hit) return hit;
		const parsed = SR.parse(
			`PXS1\ntext ${x0} ${y0} font=small color=#ffffff "${str}"`,
			'Clock'
		);
		const rgb = SR.render(parsed, {});
		const mask = new Uint8Array(SR.W * SR.H);
		for (let i = 0; i < mask.length; i++) {
			if (rgb[i * 3] || rgb[i * 3 + 1] || rgb[i * 3 + 2]) mask[i] = 1;
		}
		if (clockMasks.size > 64) clockMasks.clear();
		clockMasks.set(key, mask);
		return mask;
	}

	const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

	/**
	 * Mirrors pixeld.c clock_overlay(): HH:MM centred on (cx, cy) at cy-3 and the
	 * weekday + day of month below it at cy+5, small 5x7 font, black 1px halo,
	 * white glyphs, colon blank on odd seconds.
	 * @param {any} SR
	 * @param {ImageData} img
	 * @param {number} cx
	 * @param {number} cy
	 * @param {number} ms
	 */
	function applyClockOverlay(SR, img, cx, cy, ms) {
		const d = new Date(ms);
		const hh = String(d.getHours()).padStart(2, '0');
		const mm = String(d.getMinutes()).padStart(2, '0');
		const str = d.getSeconds() % 2 ? `${hh} ${mm}` : `${hh}:${mm}`;
		paintOutlined(SR, img, str, cx, cy - 3);
		const dateStr = `${WEEKDAYS[d.getDay()]} ${d.getDate()}`;
		if (cy + 5 + 7 <= SR.H) paintOutlined(SR, img, dateStr, cx, cy + 5);
	}

	/**
	 * Draw a 5x7 string centred on cx at y, black halo then white glyphs.
	 * @param {any} SR
	 * @param {ImageData} img
	 * @param {string} str
	 * @param {number} cx
	 * @param {number} y0
	 */
	function paintOutlined(SR, img, str, cx, y0) {
		const x0 = cx - Math.floor(SR.textWidth(str, 'small') / 2);
		const W = SR.W;
		const H = SR.H;
		const mask = clockMask(SR, str, x0, y0);
		/** @param {number} x @param {number} y @param {number} r @param {number} g @param {number} b */
		const paint = (x, y, r, g, b) => {
			if (x < 0 || y < 0 || x >= W || y >= H) return;
			const k = (y * W + x) * 4;
			img.data[k] = r;
			img.data[k + 1] = g;
			img.data[k + 2] = b;
			img.data[k + 3] = 255;
		};
		for (let y = 0; y < H; y++) {
			for (let x = 0; x < W; x++) {
				if (!mask[y * W + x]) continue;
				for (let oy = -1; oy <= 1; oy++) {
					for (let ox = -1; ox <= 1; ox++) {
						if (ox || oy) paint(x + ox, y + oy, 0, 0, 0);
					}
				}
			}
		}
		for (let y = 0; y < H; y++) {
			for (let x = 0; x < W; x++) {
				if (mask[y * W + x]) paint(x, y, 255, 255, 255);
			}
		}
	}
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
