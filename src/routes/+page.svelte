<script>
	import ScreenPreview from '$lib/components/ScreenPreview.svelte';

	let { data } = $props();

	/** @type {any} */
	let snapshot = $state(data);
	let now = $state(Date.now());
	let busy = $state(false);
	let message = $state('');

	const status = $derived(snapshot.status || {});
	const screens = $derived(snapshot.screens || []);
	const sources = $derived(snapshot.sources || []);
	const values = $derived(snapshot.values || {});
	const showing = $derived(status.showing || null);
	const manualPauseSeconds = $derived(snapshot.settings?.manualPauseSeconds ?? 30);

	const brightness = $derived({
		brightness: 100,
		autoDim: true,
		dayBrightness: 100,
		nightBrightness: 30,
		dayStart: '07:00',
		nightStart: '20:00',
		period: 'day',
		scheduleTarget: 100,
		overrideActive: false,
		overrideUntil: null,
		nextBoundary: null,
		...(snapshot.brightness || {})
	});
	let brightnessDraft = $state(/** @type {number | null} */ (null));
	const shownBrightness = $derived(brightnessDraft ?? brightness.brightness);

	const secondsToNext = $derived.by(() => {
		if (!status.nextSwitchAt) return null;
		return Math.max(0, Math.ceil((Date.parse(status.nextSwitchAt) - now) / 1000));
	});

	async function refresh() {
		try {
			const res = await fetch('/api/status', { cache: 'no-store' });
			if (res.ok) snapshot = await res.json();
		} catch {
			// transient poll failure: keep last state
		}
	}

	$effect(() => {
		const tick = setInterval(() => {
			now = Date.now();
		}, 1000);
		const poll = setInterval(refresh, 2000);
		return () => {
			clearInterval(tick);
			clearInterval(poll);
		};
	});

	/** @param {string} text */
	function flash(text) {
		message = text;
		setTimeout(() => {
			if (message === text) message = '';
		}, 2500);
	}

	/** @param {() => Promise<Response>} fn @param {string} okText */
	async function act(fn, okText) {
		if (busy) return;
		busy = true;
		try {
			const res = await fn();
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				flash(body.error || `Request failed (${res.status})`);
			} else if (okText) {
				flash(okText);
			}
			await refresh();
		} catch (err) {
			flash(err instanceof Error ? err.message : 'Request failed');
		} finally {
			busy = false;
		}
	}

	/** @param {any} screen */
	/** @param {any} screen @param {boolean} enabled */
	function setEnabled(screen, enabled) {
		return act(
			() =>
				fetch(`/api/screens/${screen.id}`, {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ enabled })
				}),
			enabled ? `${screen.name} enabled` : `${screen.name} disabled`
		);
	}

	/** @param {any} screen @param {number} seconds */
	function setDwell(screen, seconds) {
		const dwell = Math.round(Number(seconds));
		if (!Number.isFinite(dwell) || dwell < 2 || dwell > 3600) {
			flash('Dwell must be 2–3600 seconds');
			return;
		}
		return act(
			() =>
				fetch(`/api/screens/${screen.id}`, {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ dwell_seconds: dwell })
				}),
			`${screen.name} dwell ${dwell}s`
		);
	}

	/** @param {number} index @param {number} direction */
	function move(index, direction) {
		const target = index + direction;
		if (target < 0 || target >= screens.length) return;
		const ids = screens.map((/** @type {any} */ s) => s.id);
		[ids[index], ids[target]] = [ids[target], ids[index]];
		return act(
			() =>
				fetch('/api/screens/reorder', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ ids })
				}),
			'Order updated'
		);
	}

	/** @param {any} screen */
	function showNow(screen) {
		return act(
			() => fetch(`/api/screens/${screen.id}/show`, { method: 'POST' }),
			`Showing ${screen.name}`
		);
	}

	/** @param {number | string} seconds */
	function setManualPause(seconds) {
		const pause = Math.round(Number(seconds));
		if (!Number.isFinite(pause) || pause < 1 || pause > 3600) {
			flash('Step pause must be 1–3600 seconds');
			return;
		}
		return act(
			() =>
				fetch('/api/settings', {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ manualPauseSeconds: pause })
				}),
			`Step pause ${pause}s`
		);
	}

	/** @param {number | string} value */
	async function setBrightness(value) {
		const b = Math.round(Number(value));
		if (!Number.isFinite(b) || b < 0 || b > 100) {
			flash('Brightness must be 0–100');
			brightnessDraft = null;
			return;
		}
		await act(
			() =>
				fetch('/api/brightness', {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ brightness: b })
				}),
			`Brightness ${b}%`
		);
		brightnessDraft = null;
	}

	/** @param {Record<string, unknown>} patch */
	function saveBrightnessConfig(patch) {
		return act(
			() =>
				fetch('/api/brightness', {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(patch)
				}),
			'Brightness schedule saved'
		);
	}

	/** @param {'next'|'prev'|'pause'|'resume'} action */
	function rotation(action) {
		return act(
			() =>
				fetch('/api/rotation', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ action })
				}),
			`Rotation: ${action}`
		);
	}

	/** @param {number | null} ageSeconds */
	function ageText(ageSeconds) {
		if (ageSeconds === null || ageSeconds === undefined) return 'never';
		if (ageSeconds < 60) return `${ageSeconds}s ago`;
		if (ageSeconds < 3600) return `${Math.floor(ageSeconds / 60)}m ago`;
		return `${Math.floor(ageSeconds / 3600)}h ago`;
	}

	/** @param {string} iso */
	function buildStamp(iso) {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		const parts = new Intl.DateTimeFormat([], {
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			timeZoneName: 'short'
		}).formatToParts(d);
		const get = (/** @type {string} */ t) => parts.find((p) => p.type === t)?.value ?? '';
		const date = `${get('year')}-${get('month')}-${get('day')}`;
		const time = `${get('hour')}:${get('minute')}`;
		const zone = get('timeZoneName');
		return `${date} ${time}${zone ? ` ${zone}` : ''}`;
	}

	// Server rendering can't know the viewer's zone, so show the build stamp in
	// the browser's local time once mounted.
	let localBuildStamp = $state('');
	$effect(() => {
		localBuildStamp = buildStamp(__BUILD_TIME__);
	});

	/** @param {string} iso */
	function timeText(iso) {
		if (!iso) return '—';
		const d = new Date(iso);
		return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
	}
</script>

<svelte:head>
	<title>pixeldash</title>
	<meta name="description" content="Pixel dashboard control: rotation, screens and data sources" />
</svelte:head>

<div class="shell">
	<header class="top">
		<div class="brand">
			<img class="brand-icon" src="/favicon.svg" alt="" width="40" height="40" />
			<div>
				<h1 class="lede">pixeldash</h1>
				<p class="sub-lede">52×32 pixel dashboard rotation</p>
			</div>
		</div>
		<div class="badges">
			<span class={["pill", snapshot.mqttConnected ? "ok" : "bad"]}>
				MQTT {snapshot.mqttConnected ? 'connected' : 'offline'}
			</span>
			{#if status.paused}
				<span class="pill warn">paused {status.pausedRemainingSeconds}s</span>
			{/if}
		</div>
	</header>

	{#if message}
		<div class="notice info flash">{message}</div>
	{/if}

	<section class="card status-card" aria-label="Panel status">
		<div class="now">
			<div class="micro">On the panel now</div>
			<div class="showing">
				{#if showing}
					<span class="showing-name">{showing.title || showing.name}</span>
				{:else}
					<span class="muted">nothing showing yet</span>
				{/if}
			</div>
			<div class="hint">
				{#if status.paused}
					Rotation paused — resumes in {status.pausedRemainingSeconds}s
				{:else if secondsToNext !== null}
					Next switch in <span class="num">{secondsToNext}s</span>
					{#if status.nextSwitchAt}({timeText(status.nextSwitchAt)}){/if}
				{:else}
					No next switch scheduled
				{/if}
				· {status.enabledCount ?? 0}/{status.totalCount ?? 0} screens enabled
			</div>
		</div>
		<div class="controls">
			<button class="btn" disabled={busy} onclick={() => rotation('prev')}>◀ Prev</button>
			<button class="btn" disabled={busy} onclick={() => rotation('next')}>Next ▶</button>
			{#if status.paused}
				<button class="btn primary" disabled={busy} onclick={() => rotation('resume')}>Resume</button>
			{:else}
				<button class="btn" disabled={busy} onclick={() => rotation('pause')}
					>Pause {manualPauseSeconds}s</button
				>
			{/if}
			<label class="dwell">
				<span class="micro">Step pause</span>
				<input
					type="text"
					inputmode="numeric"
					class="num dwell-input"
					value={manualPauseSeconds}
					disabled={busy}
					aria-label="Manual step pause seconds"
					onchange={(e) => setManualPause(e.currentTarget.value)}
				/>
				<span class="hint">sec</span>
			</label>
		</div>
	</section>

	<h2 class="section-title">Brightness</h2>
	<section class="card brightness-card" aria-label="Brightness controls">
		<label class="brightness-slider">
			<span class="micro">Brightness</span>
			<input
				type="range"
				min="0"
				max="100"
				step="1"
				value={brightness.brightness}
				disabled={busy}
				aria-label="Panel brightness"
				oninput={(e) => (brightnessDraft = Number(e.currentTarget.value))}
				onchange={(e) => setBrightness(e.currentTarget.value)}
			/>
			<span class="num brightness-value">{shownBrightness}%</span>
		</label>
		<div class="hint brightness-status">
			{#if !brightness.autoDim}
				Auto-dim off — brightness stays where you set it.
			{:else}
				Auto-dim on · {brightness.period} ({brightness.scheduleTarget}%) · next change {timeText(
					brightness.nextBoundary
				)}
				{#if brightness.overrideActive}
					· <span class="pill warn"
						>manual override until {timeText(brightness.overrideUntil)}</span
					>
				{/if}
			{/if}
		</div>
		<div class="brightness-config">
			<label class="toggle">
				<input
					type="checkbox"
					checked={brightness.autoDim}
					disabled={busy}
					onchange={(e) => saveBrightnessConfig({ autoDim: e.currentTarget.checked })}
				/>
				<span class="micro">Auto-dim</span>
			</label>
			<label class="brightness-field">
				<span class="micro">Day</span>
				<input
					type="number"
					min="0"
					max="100"
					class="num dwell-input"
					value={brightness.dayBrightness}
					disabled={busy}
					aria-label="Day brightness"
					onchange={(e) =>
						saveBrightnessConfig({ dayBrightness: Number(e.currentTarget.value) })}
				/>
				<span class="hint">%</span>
			</label>
			<label class="brightness-field">
				<span class="micro">from</span>
				<input
					type="time"
					class="time-input"
					value={brightness.dayStart}
					disabled={busy}
					aria-label="Day start time"
					onchange={(e) => saveBrightnessConfig({ dayStart: e.currentTarget.value })}
				/>
			</label>
			<label class="brightness-field">
				<span class="micro">Night</span>
				<input
					type="number"
					min="0"
					max="100"
					class="num dwell-input"
					value={brightness.nightBrightness}
					disabled={busy}
					aria-label="Night brightness"
					onchange={(e) =>
						saveBrightnessConfig({ nightBrightness: Number(e.currentTarget.value) })}
				/>
				<span class="hint">%</span>
			</label>
			<label class="brightness-field">
				<span class="micro">from</span>
				<input
					type="time"
					class="time-input"
					value={brightness.nightStart}
					disabled={busy}
					aria-label="Night start time"
					onchange={(e) => saveBrightnessConfig({ nightStart: e.currentTarget.value })}
				/>
			</label>
		</div>
		<p class="hint brightness-help">
			Slide to set brightness now. A manual change holds until the next schedule boundary (day/night
			start), then auto-dim takes over again. Times are server local time.
		</p>
	</section>

	<h2 class="section-title">Data sources</h2>
	<div class="sources">
		{#each sources as source (source.key)}
			<div class={["card source", !source.ok && "bad"]}>
				<div class="source-head">
					<span class="source-label">{source.label}</span>
					<span class={["pill", source.ok && source.fetchedAt ? "ok" : "bad"]}>
						{source.ok ? ageText(source.ageSeconds) : 'error'}
					</span>
				</div>
				{#if source.lastError}
					<div class="source-error" title={source.lastError}>{source.lastError}</div>
				{/if}
			</div>
		{/each}
	</div>

	<h2 class="section-title">Screens · rotation order</h2>
	<div class="screens">
		{#each screens as screen, index (screen.id)}
			<article class={["card screen-card", !screen.enabled && "disabled", showing?.id === screen.id && "current"]}>
				<div class="screen-top">
					<span class="order num">{index + 1}</span>
					<ScreenPreview
						scr={screen.preview || screen.scr || ''}
						{values}
						{now}
						scale={3}
						animation={screen.kind === 'animation' || screen.kind === 'clock'
							? screen.animation
							: null}
						clock={screen.kind === 'clock'}
						label={`${screen.name} preview`}
					/>
					<div class="screen-info">
						<div class="screen-title">
							{screen.title || screen.name}
							{#if showing?.id === screen.id}<span class="pill ok">showing</span>{/if}
						</div>
						{#if (screen.kind === 'animation' || screen.kind === 'clock') && screen.animation}
							<div class="hint">{screen.animation}</div>
						{/if}
					</div>
				</div>
				<div class="screen-actions">
					<label class="dwell">
						<span class="micro">Dwell</span>
						<input
							type="text"
							inputmode="numeric"
							class="num dwell-input"
							value={screen.dwell_seconds}
							disabled={busy}
							aria-label={`${screen.name} dwell seconds`}
							onchange={(e) => setDwell(screen, Number(e.currentTarget.value))}
						/>
						<span class="hint">sec</span>
					</label>
					<label class="toggle">
						<input
							type="checkbox"
							checked={screen.enabled}
							disabled={busy}
							onchange={(e) => setEnabled(screen, e.currentTarget.checked)}
						/>
						<span class="micro">Enabled</span>
					</label>
					<div class="move-buttons">
						<button
							class="btn"
							disabled={busy || index === 0}
							aria-label={`Move ${screen.name} up`}
							onclick={() => move(index, -1)}>▲</button
						>
						<button
							class="btn"
							disabled={busy || index === screens.length - 1}
							aria-label={`Move ${screen.name} down`}
							onclick={() => move(index, 1)}>▼</button
						>
					</div>
					<button
						class="btn primary"
						disabled={busy || !screen.enabled}
						onclick={() => showNow(screen)}>Show now</button
					>
				</div>
			</article>
		{/each}
	</div>

	<footer class="foot">
		<span class="quiet">pixeldash · live previews rendered by pixel2mqtt screenrender</span>
		<span class="quiet"
			>Built <time class="num" datetime={__BUILD_TIME__}>{localBuildStamp || buildStamp(__BUILD_TIME__)}</time></span
		>
		<span class="quiet">MCP: <code>/mcp</code></span>
	</footer>
</div>

<style>
	.shell {
		max-width: 68rem;
		margin: 0 auto;
		padding: calc(14px + var(--safe-top)) 14px calc(24px + var(--safe-bottom));
	}
	.top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.brand-icon {
		width: 40px;
		height: 40px;
		flex: 0 0 auto;
		display: block;
		border-radius: 9px;
		box-shadow: 0 0 0 1px var(--line-strong);
	}
	.badges {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		justify-content: flex-end;
	}
	.status-card {
		padding: 12px 14px;
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: center;
		justify-content: space-between;
	}
	.now {
		min-width: 0;
		flex: 1 1 240px;
	}
	.showing {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 2px 0 4px;
	}
	.showing-name {
		font-size: 17px;
		font-weight: 650;
		color: var(--ink);
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.btn {
		background: transparent;
		color: var(--ink-dim);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		padding: 6px 12px;
		font: inherit;
		font-size: 12.5px;
		cursor: pointer;
	}
	.btn:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--ink);
	}
	.btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.btn.primary {
		background: var(--accent-soft);
		border-color: rgba(125, 211, 252, 0.4);
		color: var(--accent);
	}
	.brightness-card {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px 14px;
	}
	.brightness-slider {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.brightness-slider input[type='range'] {
		flex: 1;
		min-width: 0;
		accent-color: var(--accent);
		height: 22px;
	}
	.brightness-value {
		width: 42px;
		text-align: right;
		font-size: 14px;
		color: var(--ink);
	}
	.brightness-config {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.brightness-field {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.time-input {
		padding: 4px 6px;
		background: var(--bg-sunken);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		color: var(--ink);
		font: inherit;
		font-size: 12.5px;
	}
	.brightness-help {
		margin: 0;
	}
	.sources {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 8px;
	}
	.source {
		padding: 8px 10px;
		min-width: 0;
	}
	.source.bad {
		border-color: rgba(248, 113, 113, 0.35);
	}
	.source-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
	}
	.source-label {
		font-size: 12px;
		color: var(--ink-dim);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.source-error {
		margin-top: 4px;
		font-size: 10.5px;
		color: var(--bad);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.screens {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.screen-card {
		position: relative;
		padding: 10px 12px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	/* The screen on the panel gets a thick accent bar down its left edge plus a
	   brighter border and a wash of accent, so it is obvious at a glance. */
	.screen-card.current {
		padding-left: 17px;
		border-color: rgba(125, 211, 252, 0.55);
		background:
			linear-gradient(90deg, rgba(125, 211, 252, 0.1), transparent 45%),
			var(--bg-raised);
		box-shadow: 0 0 0 1px rgba(125, 211, 252, 0.3);
	}
	.screen-card.current::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 5px;
		background: var(--accent);
		border-radius: var(--radius) 0 0 var(--radius);
	}
	.screen-card.disabled {
		opacity: 0.6;
	}
	.screen-top {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.order {
		width: 20px;
		flex: 0 0 auto;
		color: var(--ink-faint);
		font-size: 12px;
		text-align: center;
	}
	.screen-info {
		min-width: 0;
		flex: 1;
	}
	.screen-title {
		font-size: 13.5px;
		font-weight: 600;
		color: var(--ink);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.screen-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.dwell,
	.toggle {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.dwell-input {
		width: 52px;
		text-align: right;
		padding: 4px 6px;
		background: var(--bg-sunken);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		color: var(--ink);
		font-size: 13px;
	}
	.toggle input {
		accent-color: var(--accent);
		width: 16px;
		height: 16px;
	}
	.move-buttons {
		display: inline-flex;
		gap: 4px;
	}
	.move-buttons .btn {
		padding: 4px 9px;
	}
	.flash {
		margin-bottom: 10px;
	}
	.foot {
		margin-top: 18px;
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 8px;
		font-size: 10.5px;
	}
	@media (max-width: 600px) {
		.shell {
			padding-left: 10px;
			padding-right: 10px;
		}
		.screen-actions {
			gap: 8px;
		}
	}
</style>
