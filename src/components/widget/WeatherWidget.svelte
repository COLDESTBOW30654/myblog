<script lang="ts">
import { onDestroy, onMount } from "svelte";

interface Props {
	class?: string;
	style?: string;
}

const { class: className = "", style = "" }: Props = $props();

interface DailyForecast {
	date: string;
	textDay: string;
	codeDay: string;
	textNight: string;
	codeNight: string;
	high: string;
	low: string;
	humidity: string;
	windDirection: string;
	windScale: string;
	precip?: string;
}

interface WeatherNow {
	temperature?: number | null;
	feelst?: number | null;
	humidity?: number | null;
	windDirection?: string;
	windScale?: string;
	windSpeed?: number | null;
	pressure?: number | null;
	precipitation?: number | null;
}

interface WeatherAlarm {
	title: string;
	type?: string;
	level?: string;
	description?: string;
}

interface WeatherPayload {
	location?: {
		id?: string;
		name?: string;
		path?: string;
	};
	now?: WeatherNow | null;
	daily?: DailyForecast[];
	alarm?: WeatherAlarm[];
	jieQi?: string;
	lastUpdate?: string;
}

const API_ENDPOINT = "https://api.blym.top/weather/";

let loading = $state(true);
let errorMsg = $state("");
let weather = $state<WeatherPayload | null>(null);
let updatedTime = $state("");
let controller: AbortController | null = null;

function mapIconKind(code: string): string {
	const map: Record<string, string> = {
		"0": "sun",
		"1": "moon-stars",
		"2": "sun",
		"3": "moon-stars",
		"4": "cloud",
		"5": "cloud-sun",
		"6": "cloud-moon",
		"7": "cloud-sun",
		"8": "cloud-moon",
		"9": "cloud-overcast",
		"10": "cloud-rain",
		"11": "cloud-lightning",
		"12": "cloud-lightning",
		"13": "cloud-drizzle",
		"14": "cloud-rain",
		"15": "cloud-rain",
		"16": "cloud-heavy-rain",
		"17": "cloud-heavy-rain",
		"18": "cloud-heavy-rain",
		"19": "cloud-hail",
		"20": "cloud-sleet",
		"21": "snowflake",
		"22": "cloud-snow",
		"23": "cloud-snow",
		"24": "snowflake",
		"25": "snowflake",
		"26": "wind",
		"27": "wind",
		"28": "wind",
		"29": "wind",
		"30": "cloud-fog",
		"31": "cloud-fog",
		"32": "wind",
		"33": "wind",
		"34": "wind",
		"35": "wind",
		"36": "tornado",
		"37": "thermometer",
		"38": "thermometer",
		"99": "cloud",
	};
	return map[String(code)] || "cloud";
}

function getDayLabel(dateStr: string, idx: number): string {
	if (idx === 0) return "今天";
	if (idx === 1) return "明天";
	const date = new Date(dateStr);
	if (Number.isNaN(date.getTime())) return dateStr;
	const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
	return weekdays[date.getDay()];
}

function formatShortDate(dateStr: string): string {
	const date = new Date(dateStr);
	if (Number.isNaN(date.getTime())) return dateStr;
	return `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatLocation(loc?: { name?: string; path?: string }): string {
	if (!loc) return "衡阳";
	if (loc.name) return loc.name;
	if (loc.path) {
		const parts = Array.from(
			new Set(
				loc.path
					.split(",")
					.map((s) => s.trim())
					.filter(Boolean),
			),
		);
		if (parts.length > 0) return parts[parts.length - 1];
	}
	return "衡阳";
}

function formatWind(dir?: string, scale?: string): string {
	const rawDir = String(dir || "").trim();
	const rawScale = String(scale ?? "").trim();
	const dirLabel = rawDir
		? (rawDir.includes("风") ? rawDir : `${rawDir}风`)
		: "";
	const scaleLabel = rawScale
		? (rawScale.includes("级") || rawScale.includes("风") ? rawScale : `${rawScale}级`)
		: "";
	return [dirLabel, scaleLabel].filter(Boolean).join(" ") || "--";
}

function hasValidMetric(val: unknown): val is number {
	return val !== null && val !== undefined && Number.isFinite(Number(val));
}

function formatWeatherText(day: DailyForecast): string {
	if (!day.textNight || day.textDay === day.textNight) return day.textDay;
	return `${day.textDay}转${day.textNight}`;
}

async function fetchWeather(force = false) {
	if (controller) controller.abort();
	controller = new AbortController();
	const timer = window.setTimeout(() => controller?.abort(), 8000);

	loading = true;
	errorMsg = "";

	try {
		const url = force ? `${API_ENDPOINT}?_t=${Date.now()}` : API_ENDPOINT;
		const res = await fetch(url, {
			method: "GET",
			cache: "no-store",
			signal: controller.signal,
		});
		if (!res.ok) {
			throw new Error(`天气服务响应异常 (${res.status})`);
		}
		const payload = await res.json();
		if (payload?.success && payload?.weather?.daily?.length) {
			weather = payload.weather;
			updatedTime = payload.weather.lastUpdate || new Date().toLocaleTimeString("zh-CN", {
				hour: "2-digit",
				minute: "2-digit",
			});
		} else {
			throw new Error(payload?.error || "未能获取到天气数据");
		}
	} catch (err) {
		if ((err as Error)?.name === "AbortError") {
			errorMsg = "天气请求超时，请点击重试";
		} else {
			errorMsg = (err as Error)?.message || "天气加载失败";
		}
	} finally {
		window.clearTimeout(timer);
		loading = false;
	}
}

onMount(() => {
	fetchWeather();
});

onDestroy(() => {
	controller?.abort();
});
</script>

{#snippet weatherSvg(kind: string, sizeClass: string)}
    {#if kind === "sun"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="4.6" fill="#f59e0b" />
            <path d="M12 2.2v2.1M12 19.7v2.1M2.2 12h2.1M19.7 12h2.1M5.07 5.07l1.48 1.48M17.45 17.45l1.48 1.48M5.07 18.93l1.48-1.48M17.45 6.55l1.48-1.48" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" />
        </svg>
    {:else if kind === "moon-stars"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.4 6.4 0 0 0 10 10Z" fill="#6366f1" />
            <path d="M17.5 3.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z" fill="#f59e0b" />
        </svg>
    {:else if kind === "cloud-sun"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="16.2" cy="7.8" r="3.2" fill="#f59e0b" />
            <path d="M16.2 2.4v1.2M21.6 7.8h-1.2M12 4.6l.85.85M20 4l-.85.85" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round" />
            <path d="M15.8 19.6H6.8a4.2 4.2 0 0 1-.38-8.38 5.1 5.1 0 0 1 9.73-1.1 3.7 3.7 0 0 1-.35 9.48Z" fill="#64748b" />
        </svg>
    {:else if kind === "cloud-moon"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M20.4 9.5a4.6 4.6 0 1 1-5.6-5.6 3.7 3.7 0 0 0 5.6 5.6Z" fill="#6366f1" />
            <path d="M15.8 19.6H6.8a4.2 4.2 0 0 1-.38-8.38 5.1 5.1 0 0 1 9.73-1.1 3.7 3.7 0 0 1-.35 9.48Z" fill="#64748b" />
        </svg>
    {:else if kind === "cloud-overcast"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M19.2 14.2h-7.8a3.4 3.4 0 0 1-.25-6.78 4.2 4.2 0 0 1 8-.9 3.1 3.1 0 0 1 .05 7.68Z" fill="#94a3b8" opacity="0.7" />
            <path d="M16.5 19.2H6.8a4.3 4.3 0 0 1-.35-8.58 5.2 5.2 0 0 1 9.95-1.15A3.8 3.8 0 0 1 16.5 19.2Z" fill="#64748b" />
        </svg>
    {:else if kind === "cloud-rain" || kind === "cloud-drizzle" || kind === "cloud-heavy-rain"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M17.2 13.6H7.2a3.7 3.7 0 0 1-.35-7.38 4.6 4.6 0 0 1 8.85-1.02A3.3 3.3 0 0 1 17.2 13.6Z" fill="#64748b" />
            <path d="M8.5 16.2l-1.3 4.2M12.5 16.2l-1.3 4.2M16.5 16.2l-1.3 4.2" stroke="#0284c7" stroke-width="2" stroke-linecap="round" />
        </svg>
    {:else if kind === "cloud-lightning"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M17.2 13.2H7.2a3.7 3.7 0 0 1-.35-7.38 4.6 4.6 0 0 1 8.85-1.02A3.3 3.3 0 0 1 17.2 13.2Z" fill="#64748b" />
            <path d="M13 11.8l-3.6 5.2h2.8l-1.2 4.8 4.8-6h-2.9l1.3-4z" fill="#f59e0b" />
        </svg>
    {:else if kind === "cloud-snow" || kind === "snowflake" || kind === "cloud-sleet" || kind === "cloud-hail"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M17.2 13.6H7.2a3.7 3.7 0 0 1-.35-7.38 4.6 4.6 0 0 1 8.85-1.02A3.3 3.3 0 0 1 17.2 13.6Z" fill="#64748b" />
            <circle cx="8" cy="17.5" r="1.35" fill="#0ea5e9" />
            <circle cx="12.2" cy="19.6" r="1.35" fill="#0ea5e9" />
            <circle cx="16.4" cy="17.5" r="1.35" fill="#0ea5e9" />
        </svg>
    {:else if kind === "cloud-fog"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M16.8 12.6H7.4a3.4 3.4 0 0 1-.32-6.78 4.3 4.3 0 0 1 8.24-.94A3.1 3.1 0 0 1 16.8 12.6Z" fill="#94a3b8" />
            <path d="M4.5 15.6h15M6 18.6h12M4.5 21.2h15" stroke="#64748b" stroke-width="2" stroke-linecap="round" />
        </svg>
    {:else if kind === "wind" || kind === "tornado"}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" stroke="#0d9488" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M10.2 5.2a2.2 2.2 0 1 1 1.6 3.7H3M17.8 8.2a2.6 2.6 0 1 1 2 4.3H3M13.6 18.8a2.2 2.2 0 1 0 1.6-3.7H3" />
        </svg>
    {:else}
        <svg class={sizeClass} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M17.5 18.5H7.2a4.6 4.6 0 0 1-.4-9.18 5.6 5.6 0 0 1 10.65-1.26A4.1 4.1 0 0 1 17.5 18.5Z" fill="#64748b" />
        </svg>
    {/if}
{/snippet}

<section class={`card-base pb-4 ${className}`} {style} aria-label="实时天气">
    <div class="flex items-center justify-between ml-8 mr-4 mt-4 mb-3 relative
        before:w-1 before:h-4 before:rounded-md before:bg-[var(--primary)]
        before:absolute before:left-[-16px] before:top-[5px]">
        <div class="font-bold text-lg text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
            <span>实时天气</span>
        </div>
        <div class="flex items-center gap-1.5">
            {#if weather?.location}
                <span
                    class="text-xs text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1"
                    title={weather.location.path || weather.location.name}
                >
                    <svg class="w-3.5 h-3.5 text-[var(--primary)]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 0 1 0-5 2.5 2.5 0 0 1 0 5z" />
                    </svg>
                    {formatLocation(weather.location)}
                </span>
            {/if}
            <button
                type="button"
                class="btn-plain rounded-lg w-7 h-7 active:scale-90"
                onclick={() => fetchWeather(true)}
                aria-label="刷新天气"
                title="刷新天气"
            >
                <svg class={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
                </svg>
            </button>
        </div>
    </div>

    <div class="px-4">
        {#if loading && !weather}
            <div class="rounded-xl p-4 bg-[var(--btn-regular-bg)] text-center text-xs text-neutral-500 dark:text-neutral-400">
                正在同步天气实况...
            </div>
        {:else if errorMsg && !weather}
            <div class="rounded-xl p-4 bg-[var(--btn-regular-bg)] flex flex-col items-center gap-2 text-center">
                <p class="text-xs text-neutral-600 dark:text-neutral-400">{errorMsg}</p>
                <button
                    type="button"
                    class="btn-regular px-3 py-1 rounded-lg text-xs font-bold"
                    onclick={() => fetchWeather(true)}
                >
                    重新加载
                </button>
            </div>
        {:else if weather?.daily?.length}
            {@const today = weather.daily[0]}
            {@const now = weather.now}
            {@const hasLiveTemp = hasValidMetric(now?.temperature)}
            {@const humVal = hasValidMetric(now?.humidity) ? `${now?.humidity}%` : (today.humidity && today.humidity !== "0" ? `${today.humidity}%` : "--")}
            <div class="rounded-xl p-3 bg-[var(--btn-regular-bg)] mb-2.5">
                {#if weather.alarm?.length}
                    <div
                        class="flex items-center gap-1.5 px-2 py-1 mb-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-semibold"
                        title={weather.alarm[0].description || weather.alarm[0].title}
                    >
                        <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
                        </svg>
                        <span class="truncate">{weather.alarm[0].title}</span>
                    </div>
                {/if}
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5">
                        <div class="w-11 h-11 rounded-xl bg-white/75 dark:bg-black/25 flex items-center justify-center shrink-0">
                            {@render weatherSvg(mapIconKind(today.codeDay), "w-7 h-7")}
                        </div>
                        <div>
                            <div class="flex items-baseline gap-1.5 leading-none">
                                <span class="text-xl font-extrabold text-neutral-900 dark:text-neutral-50 font-mono">{hasLiveTemp ? now?.temperature : today.high}°</span>
                                {#if hasLiveTemp}
                                    <span class="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono">{today.low}~{today.high}°C</span>
                                {:else}
                                    <span class="text-xs text-neutral-500 dark:text-neutral-400 font-mono">/ {today.low}°C</span>
                                {/if}
                            </div>
                            <div class="text-xs font-semibold text-[var(--btn-content)] mt-1 flex items-center gap-1.5 flex-wrap">
                                <span>{formatWeatherText(today)}</span>
                                {#if hasValidMetric(now?.feelst)}
                                    <span class="text-[10px] font-normal text-neutral-500 dark:text-neutral-400">体感 {now?.feelst}°</span>
                                {/if}
                                {#if weather.jieQi}
                                    <span class="text-[10px] px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10">{weather.jieQi}</span>
                                {/if}
                            </div>
                        </div>
                    </div>
                </div>
                <div class="grid grid-cols-2 gap-1.5 mt-2.5 pt-2 border-t border-black/5 dark:border-white/10 text-[11px] text-neutral-600 dark:text-neutral-300">
                    <div class="flex items-center gap-1">
                        <svg class="w-3.5 h-3.5 text-[var(--primary)] shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
                        </svg>
                        <span>湿度 {humVal}</span>
                    </div>
                    <div class="flex items-center justify-end gap-1 truncate">
                        <svg class="w-3.5 h-3.5 text-[var(--primary)] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                            <path d="M10.2 5.2a2.2 2.2 0 1 1 1.6 3.7H3M17.8 8.2a2.6 2.6 0 1 1 2 4.3H3" />
                        </svg>
                        <span class="truncate">{formatWind(now?.windDirection || today.windDirection, now?.windScale || today.windScale)}</span>
                    </div>
                </div>
            </div>

            <div class="flex flex-col gap-1.5">
                {#each weather.daily.slice(0, 3) as day, i}
                    <div class="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-black/[0.03] dark:bg-white/[0.04] text-xs">
                        <div class="flex items-center gap-1.5 min-w-0">
                            <span class="font-semibold text-neutral-700 dark:text-neutral-200 w-8 shrink-0">{getDayLabel(day.date, i)}</span>
                            <span class="text-[11px] text-neutral-400 shrink-0">{formatShortDate(day.date)}</span>
                        </div>
                        <div class="flex items-center gap-1.5">
                            {@render weatherSvg(mapIconKind(day.codeDay), "w-4 h-4 shrink-0")}
                            <span class="text-neutral-600 dark:text-neutral-300 truncate max-w-[4.5rem]">{day.textDay}</span>
                        </div>
                        <span class="font-mono text-[11px] font-bold text-neutral-700 dark:text-neutral-200 shrink-0">
                            {day.low}~{day.high}°
                        </span>
                    </div>
                {/each}
            </div>

            {#if updatedTime}
                <div class="mt-2 text-right text-[10px] text-neutral-400">
                    更新于 {updatedTime}
                </div>
            {/if}
        {/if}
    </div>
</section>
