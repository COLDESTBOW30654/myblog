<script lang="ts">
import { onDestroy, onMount } from "svelte";

interface Props {
	class?: string;
	style?: string;
}

const { class: className = "", style = "" }: Props = $props();

interface CalendarDay {
	solarDate: string;
	year: number;
	month: number;
	day: number;
	dayOfWeek: number; // 1 (Mon) .. 7 (Sun)
	monthStr: string;
	dayStr: string;
	ganZhiYear: string;
	zodiac: string;
	solarTerm: string | null;
	festival: string | null;
	isRest: boolean;
	isWork: boolean;
	shortDisplay: string;
	fullLunar: string;
	isCurrentMonth: boolean;
	isToday: boolean;
}

interface MonthCalendarData {
	year: number;
	month: number;
	title: string;
	ganZhi: string;
	todayStr: string;
	days: CalendarDay[];
}

interface HolidayEntry {
	name: string;
	is_rest: boolean;
	is_work: boolean;
}

const CALENDAR_API = "https://blog.blym.top/api/calendar.php";

const LUNAR_INFO = [
	0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
	0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
	0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
	0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x04950,
	0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
	0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
	0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
	0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
	0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
	0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
	0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
	0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
	0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
	0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
	0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
];

const SOLAR_TERMS = [
	"小寒", "大寒", "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至",
	"小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至",
];

const SOLAR_TERM_INFO = [
	0, 21208, 42467, 63836, 85337, 107014, 128867, 150921, 173149, 195551, 218072, 240693,
	263343, 285989, 308563, 331033, 353350, 375494, 397447, 419210, 440795, 462224, 483532, 504758,
];

const GAN = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const ZHI = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
const ANIMALS = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
const CHINESE_MONTHS = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
const CHINESE_DAYS = [
	"初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
	"十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
	"廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

const SOLAR_FESTIVALS: Record<string, string> = {
	"01-01": "元旦",
	"02-14": "情人节",
	"03-08": "妇女节",
	"03-12": "植树节",
	"04-01": "愚人节",
	"05-01": "劳动节",
	"05-04": "青年节",
	"06-01": "儿童节",
	"07-01": "建党节",
	"08-01": "建军节",
	"09-10": "教师节",
	"10-01": "国庆节",
	"10-24": "程序员节",
	"12-24": "平安夜",
	"12-25": "圣诞节",
};

const LUNAR_FESTIVALS: Record<string, string> = {
	"01-01": "春节",
	"01-15": "元宵节",
	"02-02": "龙抬头",
	"05-05": "端午节",
	"07-07": "七夕节",
	"07-15": "中元节",
	"08-15": "中秋节",
	"09-09": "重阳节",
	"12-08": "腊八节",
	"12-23": "北方小年",
	"12-24": "南方小年",
};

const BUILTIN_HOLIDAYS: Record<string, HolidayEntry> = {
	"2025-01-01": { name: "元旦", is_rest: true, is_work: false },
	"2025-01-26": { name: "春节补班", is_rest: false, is_work: true },
	"2025-01-28": { name: "除夕", is_rest: true, is_work: false },
	"2025-01-29": { name: "春节", is_rest: true, is_work: false },
	"2025-01-30": { name: "春节", is_rest: true, is_work: false },
	"2025-01-31": { name: "春节", is_rest: true, is_work: false },
	"2025-02-01": { name: "春节", is_rest: true, is_work: false },
	"2025-02-02": { name: "春节", is_rest: true, is_work: false },
	"2025-02-03": { name: "春节", is_rest: true, is_work: false },
	"2025-02-04": { name: "春节", is_rest: true, is_work: false },
	"2025-02-08": { name: "春节补班", is_rest: false, is_work: true },
	"2025-04-04": { name: "清明节", is_rest: true, is_work: false },
	"2025-04-05": { name: "清明节", is_rest: true, is_work: false },
	"2025-04-06": { name: "清明节", is_rest: true, is_work: false },
	"2025-04-27": { name: "劳动节补班", is_rest: false, is_work: true },
	"2025-05-01": { name: "劳动节", is_rest: true, is_work: false },
	"2025-05-02": { name: "劳动节", is_rest: true, is_work: false },
	"2025-05-03": { name: "劳动节", is_rest: true, is_work: false },
	"2025-05-04": { name: "劳动节", is_rest: true, is_work: false },
	"2025-05-05": { name: "劳动节", is_rest: true, is_work: false },
	"2025-05-31": { name: "端午节", is_rest: true, is_work: false },
	"2025-06-01": { name: "端午节", is_rest: true, is_work: false },
	"2025-06-02": { name: "端午节", is_rest: true, is_work: false },
	"2025-09-28": { name: "国庆中秋补班", is_rest: false, is_work: true },
	"2025-10-01": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-02": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-03": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-04": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-05": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-06": { name: "中秋节", is_rest: true, is_work: false },
	"2025-10-07": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-08": { name: "国庆节", is_rest: true, is_work: false },
	"2025-10-11": { name: "国庆节补班", is_rest: false, is_work: true },
	"2026-01-01": { name: "元旦", is_rest: true, is_work: false },
	"2026-01-02": { name: "元旦", is_rest: true, is_work: false },
	"2026-01-03": { name: "元旦", is_rest: true, is_work: false },
	"2026-01-04": { name: "元旦补班", is_rest: false, is_work: true },
	"2026-02-15": { name: "春节补班", is_rest: false, is_work: true },
	"2026-02-16": { name: "除夕", is_rest: true, is_work: false },
	"2026-02-17": { name: "春节", is_rest: true, is_work: false },
	"2026-02-18": { name: "春节", is_rest: true, is_work: false },
	"2026-02-19": { name: "春节", is_rest: true, is_work: false },
	"2026-02-20": { name: "春节", is_rest: true, is_work: false },
	"2026-02-21": { name: "春节", is_rest: true, is_work: false },
	"2026-02-22": { name: "春节", is_rest: true, is_work: false },
	"2026-02-23": { name: "春节", is_rest: true, is_work: false },
	"2026-02-28": { name: "春节补班", is_rest: false, is_work: true },
	"2026-04-04": { name: "清明节", is_rest: true, is_work: false },
	"2026-04-05": { name: "清明节", is_rest: true, is_work: false },
	"2026-04-06": { name: "清明节", is_rest: true, is_work: false },
	"2026-04-26": { name: "劳动节补班", is_rest: false, is_work: true },
	"2026-05-01": { name: "劳动节", is_rest: true, is_work: false },
	"2026-05-02": { name: "劳动节", is_rest: true, is_work: false },
	"2026-05-03": { name: "劳动节", is_rest: true, is_work: false },
	"2026-05-04": { name: "劳动节", is_rest: true, is_work: false },
	"2026-05-05": { name: "劳动节", is_rest: true, is_work: false },
	"2026-05-09": { name: "劳动节补班", is_rest: false, is_work: true },
	"2026-06-19": { name: "端午节", is_rest: true, is_work: false },
	"2026-06-20": { name: "端午节", is_rest: true, is_work: false },
	"2026-06-21": { name: "端午节", is_rest: true, is_work: false },
	"2026-09-20": { name: "中秋节补班", is_rest: false, is_work: true },
	"2026-09-25": { name: "中秋节", is_rest: true, is_work: false },
	"2026-09-26": { name: "中秋节", is_rest: true, is_work: false },
	"2026-09-27": { name: "中秋节", is_rest: true, is_work: false },
	"2026-10-01": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-02": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-03": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-04": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-05": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-06": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-07": { name: "国庆节", is_rest: true, is_work: false },
	"2026-10-10": { name: "国庆节补班", is_rest: false, is_work: true },
	"2027-01-01": { name: "元旦", is_rest: true, is_work: false },
	"2027-01-02": { name: "元旦", is_rest: true, is_work: false },
	"2027-01-03": { name: "元旦", is_rest: true, is_work: false },
	"2027-02-05": { name: "除夕", is_rest: true, is_work: false },
	"2027-02-06": { name: "春节", is_rest: true, is_work: false },
	"2027-02-07": { name: "春节", is_rest: true, is_work: false },
	"2027-02-08": { name: "春节", is_rest: true, is_work: false },
	"2027-02-09": { name: "春节", is_rest: true, is_work: false },
	"2027-02-10": { name: "春节", is_rest: true, is_work: false },
	"2027-02-11": { name: "春节", is_rest: true, is_work: false },
	"2027-02-12": { name: "春节", is_rest: true, is_work: false },
	"2027-04-05": { name: "清明节", is_rest: true, is_work: false },
	"2027-05-01": { name: "劳动节", is_rest: true, is_work: false },
	"2027-06-09": { name: "端午节", is_rest: true, is_work: false },
	"2027-09-15": { name: "中秋节", is_rest: true, is_work: false },
	"2027-10-01": { name: "国庆节", is_rest: true, is_work: false },
	"2027-10-02": { name: "国庆节", is_rest: true, is_work: false },
	"2027-10-03": { name: "国庆节", is_rest: true, is_work: false },
};

function getLeapMonth(year: number): number {
	return (LUNAR_INFO[year - 1900] ?? 0) & 0xf;
}

function getLeapDays(year: number): number {
	if (getLeapMonth(year)) {
		return ((LUNAR_INFO[year - 1900] ?? 0) & 0x10000) !== 0 ? 30 : 29;
	}
	return 0;
}

function getMonthDays(year: number, month: number): number {
	return ((LUNAR_INFO[year - 1900] ?? 0) & (0x10000 >> month)) !== 0 ? 30 : 29;
}

function getLunarYearDays(year: number): number {
	let sum = 348;
	const info = LUNAR_INFO[year - 1900] ?? 0;
	for (let i = 0x8000; i > 0x8; i >>= 1) {
		sum += (info & i) !== 0 ? 1 : 0;
	}
	return sum + getLeapDays(year);
}

function getTermDay(year: number, n: number): number {
	const baseUtc = Date.UTC(1900, 0, 6, 2, 5, 0);
	const offsetMs = 31556925974.7 * (year - 1900) + SOLAR_TERM_INFO[n] * 60000;
	const utcTime = baseUtc + offsetMs;
	const cstDate = new Date(utcTime + 8 * 3600 * 1000);
	return cstDate.getUTCDate();
}

function getSolarTerm(year: number, month: number, day: number): string | null {
	const idx1 = (month - 1) * 2;
	const idx2 = idx1 + 1;
	if (day === getTermDay(year, idx1)) return SOLAR_TERMS[idx1];
	if (day === getTermDay(year, idx2)) return SOLAR_TERMS[idx2];
	return null;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

function truncateLabel(str: string, maxChars: number): string {
	const chars = Array.from(str);
	if (chars.length > maxChars) {
		return `${chars.slice(0, maxChars).join("")}…`;
	}
	return str;
}

function convertSolarToLunar(year: number, month: number, day: number, todayStr: string): CalendarDay {
	const baseUtc = Date.UTC(1900, 0, 31);
	const targetUtc = Date.UTC(year, month - 1, day);
	let offset = Math.round((targetUtc - baseUtc) / 86400000);

	let lunarYear = 1900;
	for (; lunarYear < 2050 && offset > 0; lunarYear++) {
		const daysInYear = getLunarYearDays(lunarYear);
		if (offset < daysInYear) break;
		offset -= daysInYear;
	}

	const leapMonth = getLeapMonth(lunarYear);
	let isLeap = false;
	let lunarMonth = 1;
	for (let m = 1; m <= 12; m++) {
		let daysInMonth = 0;
		if (leapMonth > 0 && m === leapMonth + 1 && !isLeap) {
			m--;
			isLeap = true;
			daysInMonth = getLeapDays(lunarYear);
		} else {
			daysInMonth = getMonthDays(lunarYear, m);
		}
		if (offset < daysInMonth) {
			lunarMonth = m;
			break;
		}
		offset -= daysInMonth;
		if (isLeap && m === leapMonth + 1) {
			isLeap = false;
		}
	}

	const lunarDay = Math.max(1, offset + 1);
	const ganZhiYear = `${GAN[(lunarYear - 4) % 10]}${ZHI[(lunarYear - 4) % 12]}年`;
	const zodiac = ANIMALS[(lunarYear - 4) % 12];
	const monthStr = `${isLeap ? "闰" : ""}${CHINESE_MONTHS[lunarMonth - 1] ?? "正"}月`;
	const dayStr = CHINESE_DAYS[lunarDay - 1] ?? "初一";
	const solarTerm = getSolarTerm(year, month, day);

	const solarKey = `${pad2(month)}-${pad2(day)}`;
	const lunarKey = `${pad2(lunarMonth)}-${pad2(lunarDay)}`;
	const dateStr = `${year}-${pad2(month)}-${pad2(day)}`;

	let festival: string | null = null;
	let isRest = false;
	let isWork = false;

	const holiday = BUILTIN_HOLIDAYS[dateStr];
	if (holiday) {
		festival = holiday.name;
		isRest = holiday.is_rest;
		isWork = holiday.is_work;
	}

	if (!festival) {
		if (LUNAR_FESTIVALS[lunarKey]) {
			festival = LUNAR_FESTIVALS[lunarKey];
		} else if (lunarMonth === 12 && lunarDay === getMonthDays(lunarYear, 12)) {
			festival = "除夕";
		} else if (SOLAR_FESTIVALS[solarKey]) {
			festival = SOLAR_FESTIVALS[solarKey];
		} else if (solarTerm) {
			festival = solarTerm;
		}
	}

	const rawShort = festival || solarTerm || (lunarDay === 1 ? monthStr : dayStr);
	const jsDay = new Date(year, month - 1, day).getDay();
	const dayOfWeek = jsDay === 0 ? 7 : jsDay;

	return {
		solarDate: dateStr,
		year,
		month,
		day,
		dayOfWeek,
		monthStr,
		dayStr,
		ganZhiYear,
		zodiac,
		solarTerm,
		festival,
		isRest,
		isWork,
		shortDisplay: truncateLabel(rawShort, 3),
		fullLunar: `${ganZhiYear} [${zodiac}] ${monthStr}${dayStr}`,
		isCurrentMonth: true,
		isToday: dateStr === todayStr,
	};
}

function buildLocalMonthCalendar(year: number, month: number): MonthCalendarData {
	const now = new Date();
	const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
	const daysInMonth = new Date(year, month, 0).getDate();
	const firstJsDay = new Date(year, month - 1, 1).getDay();
	const firstDayWeek = firstJsDay === 0 ? 7 : firstJsDay; // 1 (Mon)..7 (Sun)

	const days: CalendarDay[] = [];

	if (firstDayWeek > 1) {
		const prevDate = new Date(year, month - 1, 0);
		const prevYear = prevDate.getFullYear();
		const prevMonth = prevDate.getMonth() + 1;
		const prevDaysInMonth = prevDate.getDate();
		const startDay = prevDaysInMonth - (firstDayWeek - 2);
		for (let d = startDay; d <= prevDaysInMonth; d++) {
			const info = convertSolarToLunar(prevYear, prevMonth, d, todayStr);
			info.isCurrentMonth = false;
			days.push(info);
		}
	}

	for (let d = 1; d <= daysInMonth; d++) {
		days.push(convertSolarToLunar(year, month, d, todayStr));
	}

	const totalCells = days.length > 35 ? 42 : 35;
	const remaining = totalCells - days.length;
	if (remaining > 0) {
		const nextDate = new Date(year, month, 1);
		const nextYear = nextDate.getFullYear();
		const nextMonth = nextDate.getMonth() + 1;
		for (let d = 1; d <= remaining; d++) {
			const info = convertSolarToLunar(nextYear, nextMonth, d, todayStr);
			info.isCurrentMonth = false;
			days.push(info);
		}
	}

	const monthAnchor = convertSolarToLunar(year, month, 1, todayStr);

	return {
		year,
		month,
		title: `${year}年 ${month}月`,
		ganZhi: `${monthAnchor.ganZhiYear} · 生肖 [${monthAnchor.zodiac}]`,
		todayStr,
		days,
	};
}

const initNow = new Date();
let currentYear = $state(initNow.getFullYear());
let currentMonth = $state(initNow.getMonth() + 1);

const initTodayStr = `${initNow.getFullYear()}-${pad2(initNow.getMonth() + 1)}-${pad2(initNow.getDate())}`;
const todayInfo = convertSolarToLunar(
	initNow.getFullYear(),
	initNow.getMonth() + 1,
	initNow.getDate(),
	initTodayStr,
);
const todayWeekdayLabel = `周${["日", "一", "二", "三", "四", "五", "六"][initNow.getDay()]}`;

let calendarData = $state<MonthCalendarData>(
	buildLocalMonthCalendar(initNow.getFullYear(), initNow.getMonth() + 1),
);
let activeAbort: AbortController | null = null;

async function syncRemoteCalendar(year: number, month: number) {
	if (activeAbort) activeAbort.abort();
	activeAbort = new AbortController();
	const timer = window.setTimeout(() => activeAbort?.abort(), 4500);

	try {
		const res = await fetch(`${CALENDAR_API}?year=${year}&month=${month}`, {
			method: "GET",
			signal: activeAbort.signal,
		});
		if (!res.ok) return;
		const payload = await res.json();
		if (
			payload?.success &&
			payload?.data?.days?.length &&
			currentYear === year &&
			currentMonth === month
		) {
			calendarData = payload.data;
		}
	} catch {
		// Keep local built-in lunar + holiday calendar silently when offline
	} finally {
		window.clearTimeout(timer);
	}
}

function switchMonth(delta: number) {
	let nextMonth = currentMonth + delta;
	let nextYear = currentYear;
	if (nextMonth > 12) {
		nextMonth = 1;
		nextYear += 1;
	} else if (nextMonth < 1) {
		nextMonth = 12;
		nextYear -= 1;
	}
	currentYear = nextYear;
	currentMonth = nextMonth;
	calendarData = buildLocalMonthCalendar(currentYear, currentMonth);
	syncRemoteCalendar(currentYear, currentMonth);
}

function resetToday() {
	const now = new Date();
	currentYear = now.getFullYear();
	currentMonth = now.getMonth() + 1;
	calendarData = buildLocalMonthCalendar(currentYear, currentMonth);
	syncRemoteCalendar(currentYear, currentMonth);
}

onMount(() => {
	syncRemoteCalendar(currentYear, currentMonth);
});

onDestroy(() => {
	activeAbort?.abort();
});
</script>

<section class={`card-base pb-4 ${className}`} {style} aria-label="混合日历">
    <div class="flex items-start justify-between ml-8 mr-4 mt-4 mb-3 relative
        before:w-1 before:h-4 before:rounded-md before:bg-[var(--primary)]
        before:absolute before:left-[-16px] before:top-[5px]">
        <div class="min-w-0">
            <div class="font-bold text-lg text-neutral-900 dark:text-neutral-100 leading-tight">
                {calendarData.title}
            </div>
            <div class="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                {calendarData.ganZhi}
            </div>
        </div>
        <div class="flex items-center gap-1 shrink-0 pt-0.5">
            <button
                type="button"
                class="cal-nav-btn"
                onclick={() => switchMonth(-1)}
                aria-label="上一月"
                title="上一月"
            >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
                </svg>
            </button>
            <button
                type="button"
                class="cal-nav-btn cal-today-btn"
                onclick={resetToday}
                aria-label="回到本月"
                title="回到本月"
            >
                今
            </button>
            <button
                type="button"
                class="cal-nav-btn"
                onclick={() => switchMonth(1)}
                aria-label="下一月"
                title="下一月"
            >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
                </svg>
            </button>
        </div>
    </div>

    <div class="px-4">
        <div class="flex items-center gap-3 px-3 py-2 rounded-xl bg-[var(--btn-regular-bg)] mb-2.5">
            <div class="flex flex-col items-center pr-3 border-r border-black/10 dark:border-white/10 leading-none">
                <span class="text-2xl font-black font-mono text-[var(--primary)]">{todayInfo.day}</span>
                <span class="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">{todayWeekdayLabel}</span>
            </div>
            <div class="min-w-0 flex-1">
                <div class="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                    {todayInfo.monthStr}{todayInfo.dayStr}
                </div>
                <div class="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                    {#if todayInfo.festival}
                        <span class="inline-block px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 font-bold">
                            {todayInfo.festival}
                        </span>
                    {:else if todayInfo.solarTerm}
                        <span class="inline-block px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                            {todayInfo.solarTerm}
                        </span>
                    {:else}
                        <span>{todayInfo.ganZhiYear} [{todayInfo.zodiac}]</span>
                    {/if}
                </div>
            </div>
        </div>

        <div class="grid grid-cols-7 text-center text-[11px] font-bold text-neutral-400 mb-1">
            <span>一</span><span>二</span><span>三</span><span>四</span><span>五</span>
            <span class="text-rose-400">六</span>
            <span class="text-rose-400">日</span>
        </div>

        <div class="grid grid-cols-7 gap-0.5">
            {#each calendarData.days as d}
                <div
                    class={`cal-cell ${d.isToday ? "today" : ""} ${!d.isCurrentMonth ? "other-month" : ""} ${d.dayOfWeek >= 6 ? "weekend" : ""}`}
                    title={`${d.solarDate} ${d.fullLunar}${d.festival ? ` · ${d.festival}` : ""}`}
                >
                    {#if d.isRest}
                        <span class="cal-tag-rest">休</span>
                    {:else if d.isWork}
                        <span class="cal-tag-work">班</span>
                    {/if}
                    <span class="cal-solar-num">{d.day}</span>
                    <span class={`cal-lunar-txt ${d.festival ? "fest" : ""}`}>{d.shortDisplay}</span>
                </div>
            {/each}
        </div>
    </div>
</section>

<style>
    .cal-nav-btn {
        width: 1.625rem;
        height: 1.625rem;
        border-radius: 0.5rem;
        background: var(--btn-regular-bg);
        color: var(--btn-content);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: all 0.18s ease;
        font-size: 0.6875rem;
    }

    .cal-nav-btn:hover {
        background: var(--btn-regular-bg-hover);
        color: var(--primary);
    }

    .cal-today-btn {
        font-weight: 700;
    }

    .cal-cell {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 3px 1px;
        border-radius: 0.5rem;
        min-height: 2.35rem;
        border: 1px solid transparent;
        transition: all 0.15s ease;
        user-select: none;
    }

    .cal-cell:hover {
        background: var(--btn-regular-bg);
        border-color: var(--primary);
    }

    .cal-cell.other-month {
        opacity: 0.34;
    }

    .cal-cell.weekend .cal-solar-num {
        color: #f43f5e;
    }

    .cal-cell.today {
        background: var(--primary);
        border-color: var(--primary);
    }

    .cal-cell.today .cal-solar-num,
    .cal-cell.today .cal-lunar-txt {
        color: #ffffff;
        font-weight: 800;
    }

    :global(.dark) .cal-cell.today .cal-solar-num,
    :global(.dark) .cal-cell.today .cal-lunar-txt {
        color: #0f172a;
    }

    .cal-solar-num {
        font-size: 0.75rem;
        font-weight: 700;
        line-height: 1.1;
        color: rgba(15, 23, 42, 0.85);
    }

    :global(.dark) .cal-solar-num {
        color: rgba(248, 250, 252, 0.88);
    }

    .cal-lunar-txt {
        font-size: 0.5625rem;
        line-height: 1;
        margin-top: 2px;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: rgba(100, 116, 139, 0.9);
    }

    :global(.dark) .cal-lunar-txt {
        color: rgba(148, 163, 184, 0.85);
    }

    .cal-lunar-txt.fest {
        color: #e11d48;
        font-weight: 700;
    }

    :global(.dark) .cal-lunar-txt.fest {
        color: #fb7185;
    }

    .cal-tag-rest,
    .cal-tag-work {
        position: absolute;
        top: 1px;
        right: 1px;
        font-size: 0.5rem;
        line-height: 1;
        font-weight: 800;
        transform: scale(0.8);
    }

    .cal-tag-rest {
        color: #ef4444;
    }

    .cal-tag-work {
        color: #6b7280;
    }
</style>
