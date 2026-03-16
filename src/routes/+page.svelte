<script lang="ts">
	import { Upload, Play, Pause, Settings, Download, Loader2, RotateCcw } from 'lucide-svelte';
	import { tick, onDestroy } from 'svelte';
	import WaveSurfer from 'wavesurfer.js';
	import { swapAudio } from '$lib/ffmpeg';

	// ---- STANY PLIKÓW ----
	let videoFile: File | null = $state(null);
	let videoUrl: string | null = $state(null);
	let videoElement: HTMLVideoElement | null = $state(null);
	let videoDuration: number = $state(0);
	let videoCurrentTime: number = $state(0);

	let audioFile: File | null = $state(null);
	let audioUrl: string | null = $state(null);

	// ---- STANY WAVESURFER ----
	let waveformContainer: HTMLElement | null = $state(null);
	let wavesurfer: WaveSurfer | null = null;
	let isPlaying = $state(false);

	// ---- USTAWIENIA SWAPPINGU ----
	let audioStartTime = $state(0);
	let keepOriginalAudio = $state(false);
	let originalVideoMuted = $state(true);

	// ---- STAN PRZETWARZANIA ----
	let isProcessing = $state(false);
	let progress = $state(0);
	let resultUrl: string | null = $state(null);

	// ---- EDYTOR ----
	let editorWidth = $state(0);

	function handleVideoUpload(e: Event) {
		const target = e.target as HTMLInputElement;
		if (target.files && target.files.length > 0) {
			videoFile = target.files[0];
			if (videoUrl) URL.revokeObjectURL(videoUrl);
			videoUrl = URL.createObjectURL(videoFile);
			resultUrl = null;
		}
	}

	function onVideoLoadedMetadata() {
		if (videoElement) {
			videoDuration = videoElement.duration;
			if (wavesurfer && editorWidth > 0) {
				updateZoom();
			}
		}
	}

	function onVideoTimeUpdate() {
		if (!videoElement) return;
		videoCurrentTime = videoElement.currentTime;

		if (wavesurfer) {
			const targetAudioTime = audioStartTime + videoCurrentTime;
			if (Math.abs(wavesurfer.getCurrentTime() - targetAudioTime) > 0.05) {
				wavesurfer.setTime(targetAudioTime);
			}
		}
	}

	function onVideoEnded() {
		isPlaying = false;
		if (wavesurfer) wavesurfer.pause();
	}

	async function handleAudioUpload(e: Event) {
		const target = e.target as HTMLInputElement;
		if (target.files && target.files.length > 0) {
			audioFile = target.files[0];
			if (audioUrl) URL.revokeObjectURL(audioUrl);
			audioUrl = URL.createObjectURL(audioFile);
			resultUrl = null;

			await tick(); // Poczekaj na render kontenera
			initWaveSurfer(audioUrl);
		}
	}

	async function initWaveSurfer(url: string) {
		if (!waveformContainer) return;

		if (wavesurfer) {
			wavesurfer.destroy();
		}

		wavesurfer = WaveSurfer.create({
			container: waveformContainer,
			waveColor: '#a78bfa', // purple-400
			progressColor: '#c084fc', // purple-400
			cursorWidth: 0, // ukrywamy domyślny kursor
			height: 100,
			normalize: true,
			interact: false, // seek odbywa się po osi wideo
			autoScroll: false
		});

		// Nasłuchiwanie na scroll osi audio natywnie na obiekcie WaveSurfera (API v7)
		wavesurfer.on('scroll', (visibleStartTime: number) => {
			if (Math.abs(audioStartTime - visibleStartTime) > 0.05) {
				audioStartTime = visibleStartTime;
			}
			if (videoElement && !isPlaying) {
				wavesurfer?.setTime(audioStartTime + videoCurrentTime);
			}
		});

		await wavesurfer.load(url);
		updateZoom();
	}

	function updateZoom() {
		if (!wavesurfer || !editorWidth || !videoDuration) return;
		const pxPerSec = editorWidth / videoDuration;
		wavesurfer.zoom(pxPerSec);

		// Restore scroll position
		wavesurfer.setScrollTime(audioStartTime);
	}

	$effect(() => {
		// Reaktwynie aktualizuj zoom
		if (editorWidth > 0 && videoDuration > 0 && wavesurfer) {
			updateZoom();
		}
	});

	function handleManualTimeEdit() {
		if (!wavesurfer) return;

		wavesurfer.setScrollTime(audioStartTime);

		if (videoElement && !isPlaying) {
			wavesurfer.setTime(audioStartTime + videoCurrentTime);
		}
	}

	function rewindVideo() {
		if (videoElement) {
			videoElement.currentTime = 0;
			videoCurrentTime = 0;
			if (wavesurfer) {
				wavesurfer.setTime(audioStartTime);
			}
		}
	}

	function togglePlay() {
		if (videoElement) {
			if (videoElement.paused) {
				videoElement.play();
				if (wavesurfer) {
					wavesurfer.setTime(audioStartTime + videoElement.currentTime);
					wavesurfer.play();
				}
				isPlaying = true;
			} else {
				videoElement.pause();
				wavesurfer?.pause();
				isPlaying = false;
			}
		}
	}

	function seekVideo(e: MouseEvent) {
		if (!videoElement || !videoDuration || !editorWidth) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const x = e.clientX - rect.left;
		const percent = Math.max(0, Math.min(1, x / rect.width));

		videoElement.currentTime = percent * videoDuration;
		videoCurrentTime = videoElement.currentTime;

		if (wavesurfer) {
			wavesurfer.setTime(audioStartTime + videoCurrentTime);
		}
	}

	function resetState() {
		videoFile = null;
		videoUrl = null;
		audioFile = null;
		audioUrl = null;
		resultUrl = null;
		progress = 0;
		audioStartTime = 0;
		videoCurrentTime = 0;
		videoDuration = 0;
		if (wavesurfer) {
			wavesurfer.destroy();
			wavesurfer = null;
		}
	}

	async function handleProcess() {
		if (!videoFile || !audioFile) return;

		isProcessing = true;
		progress = 0;
		resultUrl = null;

		console.log('[App] Starting handleProcess', { audioStartTime, keepOriginalAudio });

		try {
			const blob = await swapAudio({
				videoFile,
				audioFile,
				audioStartTime,
				keepOriginalAudio,
				onProgress: (p) => {
					console.log(`[FFmpeg Progress] ${Math.round(p * 100)}%`);
					progress = Math.round(p * 100);
				}
			});

			console.log('[App] Processed successfully. Blob size:', blob.size);
			resultUrl = URL.createObjectURL(blob);
		} catch (e) {
			console.error('[App] FFmpeg Error:', e);
			alert('Wystąpił błąd podczas przetwarzania: ' + e);
		} finally {
			isProcessing = false;
			console.log('[App] handleProcess execution finished.');
		}
	}

	onDestroy(() => {
		if (wavesurfer) wavesurfer.destroy();
		if (videoUrl) URL.revokeObjectURL(videoUrl);
		if (audioUrl) URL.revokeObjectURL(audioUrl);
		if (resultUrl) URL.revokeObjectURL(resultUrl);
	});
</script>

<div class="flex h-screen flex-col overflow-hidden bg-neutral-950 font-sans text-neutral-100">
	<!-- HEADER -->
	<header
		class="flex items-center justify-between border-b border-neutral-800 bg-neutral-900 px-4 py-3 md:px-6 md:py-4"
	>
		<h1
			class="bg-linear-to-r from-indigo-500 via-purple-500 to-pink-500 bg-clip-text text-2xl font-extrabold tracking-tight text-transparent"
		>
			Audio Swapper Editor
		</h1>
		<div class="flex items-center gap-4">
			<button
				onclick={resetState}
				class="flex items-center gap-2 text-sm text-neutral-400 transition-colors hover:text-white"
			>
				<RotateCcw size={16} /> Reset
			</button>
		</div>
	</header>

	<!-- MAIN WORKSPACE -->
	<main class="flex flex-1 flex-col overflow-hidden md:flex-row">
		<!-- VIDEO PREVIEW (CENTER) -->
		<div class="relative flex flex-1 flex-col items-center justify-center bg-black p-4 md:p-6">
			{#if videoFile}
				<video
					bind:this={videoElement}
					src={videoUrl}
					class="h-full w-full object-contain"
					muted={originalVideoMuted}
					onloadedmetadata={onVideoLoadedMetadata}
					ontimeupdate={onVideoTimeUpdate}
					onended={onVideoEnded}
					onclick={togglePlay}
				></video>

				{#if resultUrl}
					<div
						class="animate-in fade-in absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-8 backdrop-blur-sm"
					>
						<h2 class="mb-6 text-3xl font-bold text-emerald-400">Gotowe Wideo! 🚀</h2>
						<!-- svelte-ignore a11y_media_has_caption -->
						<video
							src={resultUrl}
							class="mb-8 h-48 w-full max-w-2xl rounded-xl border-2 border-emerald-500/30 shadow-2xl shadow-emerald-500/20 md:h-64"
							controls
						></video>

						<div class="flex gap-4">
							<!-- eslint-disable-next-line -->
							<a
								href={resultUrl}
								download="swapped_video.mp4"
								rel="external"
								class="flex items-center gap-2 rounded-xl bg-emerald-500 px-8 py-4 font-bold text-emerald-950 shadow-lg shadow-emerald-500/20 transition-all hover:-translate-y-1 hover:bg-emerald-400"
							>
								<Download size={20} /> Pobierz Plik
							</a>
							<button
								onclick={() => (resultUrl = null)}
								class="rounded-xl bg-neutral-800 px-8 py-4 font-bold text-white transition hover:bg-neutral-700"
							>
								Zamknij
							</button>
						</div>
					</div>
				{/if}
			{:else}
				<div class="flex flex-col items-center text-neutral-600">
					<Upload size={48} class="mb-4 opacity-50" />
					<p class="text-lg">Dodaj wideo bazowe z panelu po prawej, aby rozpocząć edycję.</p>
				</div>
			{/if}
		</div>

		<!-- RIGHT SIDEBAR (SETTINGS) -->
		<div
			class="flex w-full min-h-0 flex-1 flex-col border-t border-neutral-800 bg-neutral-900 md:flex-none md:w-96 md:border-t-0 md:border-l"
		>
			<div class="flex-1 space-y-4 overflow-y-auto p-3 md:space-y-8 md:p-6 lg:overflow-visible">
				<div class="grid grid-cols-2 gap-3 md:grid-cols-1 md:gap-8">
					<!-- VIDEO UPLOAD -->
					<section>
						<h3 class="mb-2 text-[10px] font-bold tracking-wider text-neutral-500 uppercase md:mb-3 md:text-sm">
							1. Wideo Bazowe
						</h3>
						<label
							class="flex h-24 w-full cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-neutral-700 bg-neutral-800/50 transition-colors hover:border-indigo-500 hover:bg-neutral-800 md:h-32"
						>
							{#if videoFile}
								<div class="w-full overflow-hidden px-2 text-center md:px-4">
									<p class="w-full truncate text-xs font-medium text-indigo-400 md:text-sm">
										{videoFile.name}
									</p>
									<p class="mt-0.5 text-[10px] text-neutral-500 md:text-xs">Kliknij, by zmienić</p>
								</div>
							{:else}
								<Upload class="mb-1 h-5 w-5 text-neutral-500 md:mb-2 md:h-6 md:w-6" />
								<p class="text-xs text-neutral-400">Wideo</p>
							{/if}
							<input
								type="file"
								accept="video/mp4,video/webm"
								class="hidden"
								onchange={handleVideoUpload}
							/>
						</label>
					</section>

					<!-- AUDIO UPLOAD -->
					<section>
						<h3 class="mb-2 text-[10px] font-bold tracking-wider text-neutral-500 uppercase md:mb-3 md:text-sm">
							2. Ścieżka Audio
						</h3>
						<label
							class="flex h-24 w-full cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-neutral-700 bg-neutral-800/50 transition-colors hover:border-purple-500 hover:bg-neutral-800 md:h-32"
						>
							{#if audioFile}
								<div class="w-full overflow-hidden px-2 text-center md:px-4">
									<p class="w-full truncate text-xs font-medium text-purple-400 md:text-sm">
										{audioFile.name}
									</p>
									<p class="mt-0.5 text-[10px] text-neutral-500 md:text-xs">Zmień plik</p>
								</div>
							{:else}
								<Upload class="mb-1 h-5 w-5 text-neutral-500 md:mb-2 md:h-6 md:w-6" />
								<p class="text-xs text-neutral-400">Audio</p>
							{/if}
							<input type="file" accept="audio/*" class="hidden" onchange={handleAudioUpload} />
						</label>
					</section>
				</div>
			</div>

			<!-- OPTIONS -->
			{#if videoFile && audioFile}
				<section class="animate-in fade-in space-y-3 p-3 pt-0 md:mt-0 md:p-6 md:pt-0">
					<h3 class="mb-2 text-[10px] font-bold tracking-wider text-neutral-500 uppercase md:mb-3 md:text-sm">
						3. Eksport i Odtwarzanie
					</h3>

					<div class="grid grid-cols-2 gap-2 md:grid-cols-1 md:gap-3">
						<!-- MUTE ORIGINAL AUDIO TOGGLE -->
						<div
							class="flex items-center space-x-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2 md:space-x-3 md:p-4"
						>
							<input
								type="checkbox"
								id="muteOriginal"
								bind:checked={originalVideoMuted}
								class="h-4 w-4 rounded border-neutral-700 bg-neutral-800 text-purple-500 focus:ring-purple-500 focus:ring-offset-neutral-950 md:h-5 md:w-5"
							/>
							<label
								for="muteOriginal"
								class="flex-1 cursor-pointer text-[10px] text-neutral-300 select-none md:text-sm"
							>
								Wycisz podgląd
							</label>
						</div>

						<!-- MIX AUDIO EXPORT TOGGLE -->
						<div
							class="flex items-center space-x-2 rounded-xl border border-neutral-800 bg-neutral-950 p-2 md:space-x-3 md:p-4"
						>
							<input
								type="checkbox"
								id="keepOriginal"
								bind:checked={keepOriginalAudio}
								class="h-4 w-4 rounded border-neutral-700 bg-neutral-800 text-indigo-500 focus:ring-indigo-500 focus:ring-offset-neutral-950 md:h-5 md:w-5"
							/>
							<label
								for="keepOriginal"
								class="flex-1 cursor-pointer text-[10px] text-neutral-300 select-none md:text-sm"
							>
								Zmieszaj audio
							</label>
						</div>
					</div>

					<button
						onclick={handleProcess}
						disabled={isProcessing}
						class="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 font-bold text-white shadow-lg shadow-indigo-600/20 transition-all hover:bg-indigo-500 disabled:bg-neutral-800 disabled:text-neutral-500 disabled:opacity-50 md:py-4"
					>
						{#if isProcessing}
							<div class="flex items-center gap-2">
								<Loader2 size={16} class="animate-spin md:size-18" />
								<span class="text-xs md:text-base">{progress}%</span>
							</div>
						{:else}
							<Settings size={18} class="md:size-20" /> <span class="text-xs md:text-base">Połącz i wygeneruj</span>
						{/if}
					</button>

					{#if isProcessing}
						<div class="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-neutral-800 md:mt-2">
							<div
								class="h-1 rounded-full bg-linear-to-r from-indigo-500 to-purple-500 transition-all duration-300"
								style="width: {progress}%"
							></div>
						</div>
					{/if}
				</section>
			{/if}
		</div>
	</main>

	<!-- TIMELINE EDITOR -->
	{#if videoFile && audioFile}
		<div
			class="relative flex h-auto min-h-48 shrink-0 flex-col border-t border-neutral-800 bg-neutral-900 md:h-72 md:min-h-72"
		>
			<!-- TOOLBAR -->
			<div
				class="flex h-auto items-center gap-2 border-b border-neutral-800 bg-neutral-950 px-3 py-1.5 md:h-12 md:gap-4 md:px-4 md:py-0"
			>
				<div class="flex items-center gap-1.5 md:gap-2">
					<button
						onclick={rewindVideo}
						class="flex h-7 w-7 items-center justify-center rounded-lg bg-neutral-800 text-neutral-400 shadow-lg transition hover:bg-neutral-700 hover:text-white md:h-8 md:w-8"
						title="Przewiń do początku wideo"
					>
						<RotateCcw size={14} class="md:size-16" />
					</button>
					<button
						onclick={togglePlay}
						class="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 transition hover:bg-indigo-500 md:h-8 md:w-8"
						title={isPlaying ? 'Pauza' : 'Odtwarzaj'}
					>
						{#if isPlaying}
							<Pause size={14} class="fill-current md:size-16" />
						{:else}
							<Play size={14} class="ml-0.5 fill-current md:size-16" />
						{/if}
					</button>
				</div>
				<div
					class="flex items-center gap-1 rounded border border-neutral-800 bg-neutral-900 px-1.5 py-0.5 font-mono text-[10px] text-neutral-400 md:px-2 md:py-1 md:text-sm"
				>
					<span class="text-white">{videoCurrentTime.toFixed(2)}s</span>
					<span class="opacity-30">/</span>
					<span>{videoDuration.toFixed(1)}s</span>
				</div>

				<div
					class="flex items-center gap-1.5 rounded border border-neutral-800 bg-neutral-900 px-1.5 py-0.5 text-[10px] md:gap-2 md:px-2 md:py-1 md:text-sm"
				>
					<span class="text-neutral-500 hidden sm:inline">Audio Start:</span>
					<input
						type="number"
						bind:value={audioStartTime}
						step="0.1"
						min="0"
						oninput={handleManualTimeEdit}
						class="w-12 rounded border border-neutral-700 bg-neutral-950 px-1 py-0.5 text-center text-white transition focus:border-indigo-500 focus:outline-hidden md:w-20 md:px-1 md:pl-2 md:text-left"
					/>
					<span class="text-neutral-500">s</span>
				</div>

				<div class="hidden items-center gap-2 truncate text-sm text-neutral-500 sm:flex lg:ml-auto">
					<span class="h-2 w-2 shrink-0 rounded-full bg-purple-500"></span>
					Scrolluj / Edytuj czas aby wymierzyć start
				</div>
			</div>

			<!-- TRACKS -->
			<div class="flex flex-1 flex-col overflow-hidden" bind:clientWidth={editorWidth}>
				<!-- TIMELINES CONTAINER -->
				<div class="relative flex-1 bg-neutral-900">
					<!-- PLAYHEAD (działa na obie osie chronologicznie) -->
					<div
						class="pointer-events-none absolute top-0 bottom-0 z-50 w-px bg-red-500 shadow-[0_0_4px_rgba(239,68,68,0.8)]"
						style="left: {(videoCurrentTime / (videoDuration || 1)) * 100}%"
					>
						<!-- Head -->
						<div class="absolute -top-1 -left-1.5 h-3 w-3 rotate-45 bg-red-500"></div>
					</div>

					<!-- VIDEO TRACK -->
					<div class="flex h-[80px] flex-col border-b border-neutral-800 md:h-[100px]">
						<div
							class="bg-neutral-950/40 px-3 py-1 text-[9px] font-bold tracking-widest text-neutral-500 uppercase md:text-[10px]"
						>
							Wideo (Fixed)
						</div>
						<div
							class="group relative flex-1 cursor-pointer"
							onclick={seekVideo}
							onkeydown={(e) => {
								if (e.key === 'Enter') seekVideo(e as unknown as MouseEvent);
							}}
							role="button"
							tabindex="0"
						>
							<!-- Tło reprezentujące wideo -->
							<div
								class="absolute inset-y-2 right-4 left-4 overflow-hidden rounded-md border border-indigo-500/20 bg-indigo-900/30"
							>
								<!-- Progress highlight -->
								<div
									class="absolute inset-y-0 left-0 bg-indigo-500/20"
									style="width: {(videoCurrentTime / (videoDuration || 1)) * 100}%"
								></div>
								<div
									class="flex h-full w-full items-center justify-center opacity-0 transition duration-200 group-hover:opacity-100"
								>
									<p class="rounded bg-black/50 px-2 py-1 text-xs font-medium text-indigo-400">
										Kliknij by przewinąć
									</p>
								</div>
							</div>
						</div>
					</div>

					<!-- AUDIO TRACK -->
					<div
						class="flex h-[120px] flex-col bg-neutral-950/20 transition-colors hover:bg-neutral-900 md:h-[140px]"
					>
						<div
							class="bg-neutral-950/40 px-3 py-1 text-[9px] font-bold tracking-widest text-neutral-500 uppercase md:text-[10px]"
						>
							Audio (Scroll)
						</div>
						<div class="relative flex-1">
							<!-- Kontener wavesurfer ma wbudowany scroll -->
							<div
								bind:this={waveformContainer}
								class="absolute inset-0 h-full w-full"
								title="Przeciągnij by przewinąć audio (Scroll)"
							></div>
						</div>
					</div>
				</div>
			</div>
		</div>
	{/if}
</div>
