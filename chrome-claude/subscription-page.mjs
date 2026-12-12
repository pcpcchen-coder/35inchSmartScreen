export const BILLING_PAGES = {
    chatgpt: "https://chatgpt.com/settings/billing",
    claude: "https://claude.ai/settings/billing",
};

export function isBillingPage(provider, url) {
    try {
        const page = new URL(url);
        const origin = provider === "chatgpt" ? "https://chatgpt.com" :
            provider === "claude" ? "https://claude.ai" : null;
        return page.origin === origin && (page.pathname === "/settings/billing" ||
            (provider === "claude" && page.hash === "#settings/billing"));
    } catch { return false; }
}

export function parseSubscription(lines) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const found = [];
    for (const raw of lines) {
        const text = raw.replace(/\s+/g, " ").trim();
        if (text.length > 600 || /invoice|receipt|發票|收據|信用卡|有效期限|已付款|付款方式|重設|reset/i.test(text)) continue;
        // Require a subscription event, never a bare invoice/card/reset date.
        const ends = /(?:訂閱|方案).*(?:取消|結束|到期)|(?:subscription|plan).*(?:cancel(?:led|ed|s|ing)?|ends?|expires?)|(?:cancel(?:led|ed|s|ing)?|ends?|expires?).*(?:subscription|plan)/i.test(text);
        const renews = /(?:自動)?續[訂費約]|下(?:次|一[次筆])(?:付款|扣款)|(?:renews?|renewal|next (?:payment|billing))/i.test(text);
        if (ends === renews) continue;
        let dates = [];
        for (const m of text.matchAll(/(20\d{2})(?:年|[-/])(\d{1,2})(?:月|[-/])(\d{1,2})日?/g)) {
            dates.push([+m[1], +m[2], +m[3]]);
        }
        for (const m of text.matchAll(/\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(20\d{2})\b/g)) {
            const month = months.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
            if (month) dates.push([+m[3], month, +m[2]]);
        }
        for (const m of text.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})[,]?\s+(20\d{2})\b/g)) {
            const month = months.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
            if (month) dates.push([+m[3], month, +m[1]]);
        }
        const days = new Set(dates.filter(([y,m,d]) => {
            const v = new Date(Date.UTC(y, m - 1, d));
            return v.getUTCFullYear() === y && v.getUTCMonth() === m - 1 && v.getUTCDate() === d;
        }).map(([y,m,d]) => `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`));
        if (days.size === 1) found.push({event: ends ? "ends" : "renews", date: [...days][0]});
    }
    const unique = new Map(found.map(item => [`${item.event}:${item.date}`, item]));
    // Conflicting events/dates are not guessed. Retry/report a stale date instead.
    return unique.size === 1 ? [...unique.values()][0] : null;
}

// Serialized into a temporary official billing page. DOM-only, read-only;
// sends only short subscription event lines, never invoices or account details.
export function readSubscriptionLines(provider) {
    const origin = provider === "chatgpt" ? "https://chatgpt.com" :
        provider === "claude" ? "https://claude.ai" : null;
    if (location.origin !== origin || (location.pathname !== "/settings/billing" &&
        !(provider === "claude" && location.hash === "#settings/billing"))) return [];
    const relevant = /續[訂費約]|訂閱.*(?:取消|到期|結束)|下(?:次|一[次筆])(?:付款|扣款)|subscription|renews?|renewal|next (?:payment|billing)/i;
    const visible = node => node.getBoundingClientRect().width > 0;
    const nodes = provider === "chatgpt" ? document.querySelectorAll("main p") :
        document.querySelectorAll('[role="status"], [role="dialog"] p');
    const texts = Array.from(nodes).filter(visible).map(n => n.innerText)
        .filter(text => text && text.length <= 600 && relevant.test(text));
    // Some Claude plan layouts use plain text instead of paragraphs/status.
    // Only inspect a small ancestor of the plan heading, never the whole body.
    if (provider === "claude") {
        for (const heading of document.querySelectorAll("h1,h2,h3")) {
            if (!visible(heading) || !/方案|(?:your |current )?plan/i.test(heading.innerText)) continue;
            let parent = heading.parentElement;
            for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
                if (parent.innerText.length > 1200) break;
                texts.push(...parent.innerText.split("\n").filter(t => t.length <= 600 && relevant.test(t)));
            }
        }
    }
    return [...new Set(texts)].slice(0, 8);
}
