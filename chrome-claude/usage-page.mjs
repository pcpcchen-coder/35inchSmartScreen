export function isUsagePage(url) {
    if (!url) return false;
    try {
        const page = new URL(url);
        return page.origin === "https://claude.ai" &&
            (page.pathname === "/settings/usage" || page.hash === "#settings/usage");
    } catch { return false; }
}

// Chrome serializes this function into the chosen tab.
export async function readUsagePage() {
    if (location.origin !== "https://claude.ai" ||
        (location.pathname !== "/settings/usage" && location.hash !== "#settings/usage")) return null;

    const labels = new Map([
        ["目前工作階段", "five_hour"], ["Current session", "five_hour"],
        ["本週", "seven_day"], ["This week", "seven_day"], ["All models", "seven_day"],
    ]);
    for (let attempt = 0; attempt < 24; attempt++) {
        if (location.pathname !== "/settings/usage" && location.hash !== "#settings/usage") return null;
        const result = {};
        for (const meter of document.querySelectorAll('[role="meter"][aria-valuenow]')) {
            if (meter.getBoundingClientRect().width === 0) continue;
            const id = meter.getAttribute("aria-labelledby");
            const name = (meter.getAttribute("aria-label") ||
                (id && document.getElementById(id)?.innerText.split("\n")[0]))?.trim();
            const key = labels.get(name);
            if (!key) continue;

            const value = meter.getAttribute("aria-valuenow");
            const used = Number(value);
            if (value === "" || !Number.isFinite(used) || used < 0 || used > 100) continue;

            let reset = null;
            let row = meter.parentElement;
            for (let depth = 0; depth < 5 && row; depth++, row = row.parentElement) {
                if (row.querySelectorAll('[role="meter"]').length !== 1) break;
                reset = row.innerText.split("\n").map(line => line.trim()).find(line =>
                    /(?:^Resets?\b|重[設置]$|從您的第一則訊息開始|Starts? with your first message)/i.test(line)
                ) ?? null;
                if (reset) break;
            }
            result[key] = {used, reset};
        }
        if ("seven_day" in result) return result;
        await new Promise(resolve => setTimeout(resolve, 300));
    }
    return null;
}

const zhDays = {"日": 0, "天": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6};
const enDays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function resetTimestamp(text, now, windowHours) {
    if (!text) return null;
    const zhTime = text.match(/^於\s*(上午|下午)?\s*(\d{1,2}):(\d{2})\s*重[設置]$/);
    const enTime = text.match(/^Resets?\s+at\s+(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (zhTime || enTime) {
        const time = zhTime ? zhTime.slice(2, 4).join(":") : enTime.slice(1, 3).join(":");
        const period = zhTime ? zhTime[1] : enTime[3] || "";
        const forDay = day => zhTime ? `${day}${period || ""}${time} 重設` : `Resets ${day} at ${time} ${period}`;
        const current = resetTimestamp(forDay(zhTime ? "今天" : "today"), now, windowHours);
        return current ?? resetTimestamp(forDay(zhTime ? "明天" : "tomorrow"), now, windowHours);
    }

    const calendar = text.match(/^(?:於\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(上午|下午)?\s*(\d{1,2}):(\d{2})\s*重[設置]$/);
    const zh = calendar || text.match(/^(星期|週|禮拜)?([日一二三四五六天]|今天|明天)\s*(上午|下午)?\s*(\d{1,2}):(\d{2})\s*重[設置]$/);
    const en = text.match(/^Resets?\s+(?:on\s+)?(today|tomorrow|Sun\w*|Mon\w*|Tue\w*|Wed\w*|Thu\w*|Fri\w*|Sat\w*)[\s,]*(?:at\s+)?(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    const relative = text.match(/^Resets? in\s+(?:(\d+)\s*(?:hr?s?|hours?)\s*)?(?:(\d+)\s*(?:m(?:ins?)?|minutes?))?$/i);
    if (relative && (relative[1] || relative[2])) {
        const hours = Number(relative[1] || 0) + Number(relative[2] || 0) / 60;
        return hours <= windowHours ? Math.floor(now.getTime() / 1000 + hours * 3600) : null;
    }
    if (!zh && !en) return null;
    const period = zh ? zh[3] : en[4]?.toUpperCase();
    let hours = Number(zh ? zh[4] : en[2]);
    const minutes = Number(zh ? zh[5] : en[3]);
    if (hours > 23 || minutes > 59 || (period && (hours < 1 || hours > 12))) return null;
    if (period) hours = hours % 12 + (period === "下午" || period === "PM" ? 12 : 0);
    const target = new Date(now);
    target.setHours(hours, minutes, 0, 0);
    if (calendar) {
        // Claude omits the year. Only a December window can roll into January.
        const month = Number(calendar[1]) - 1, date = Number(calendar[2]);
        const nextYear = now.getMonth() === 11 && month === 0;
        target.setFullYear(now.getFullYear() + Number(nextYear), month, date);
        if (target.getMonth() !== month || target.getDate() !== date) return null;
    } else {
        const day = zh ? zh[2] : en[1].toLowerCase();
        const relativeDay = ["today", "今天"].includes(day) ? 0 : ["tomorrow", "明天"].includes(day) ? 1 : null;
        const weekday = zh ? zhDays[day] : enDays.indexOf(day.slice(0, 3));
        const days = relativeDay ?? ((weekday - now.getDay() + 7) % 7);
        target.setDate(target.getDate() + days);
        if (relativeDay === null && target <= now) target.setDate(target.getDate() + 7);
    }
    const delay = target - now;
    return delay > 0 && delay <= (windowHours * 60 + 1) * 60_000 ? Math.floor(target.getTime() / 1000) : null;
}

export function toPayload(snapshot, now = new Date()) {
    const rate_limits = {};
    for (const [key, hours] of [["five_hour", 5], ["seven_day", 168]]) {
        const window = snapshot?.[key];
        if (!window) continue;
        const resetsAt = resetTimestamp(window.reset, now, hours);
        rate_limits[key] = {used_percentage: window.used, resets_at: resetsAt};
        if (key === "five_hour" && window.used === 0 && resetsAt === null) {
            rate_limits[key].idle = /從您的第一則訊息開始|Starts? with your first message/i.test(window.reset || "");
        }
    }
    return {rate_limits};
}
