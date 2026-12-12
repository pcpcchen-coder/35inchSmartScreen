import {BILLING_PAGES, isBillingPage, parseSubscription, readSubscriptionLines} from "./subscription-page.mjs";

export const BILLING_ALARM = "subscription-dates-sync";
export const CLEANUP_ALARM = "subscription-dates-cleanup";
export const BILLING_ORIGINS = ["https://claude.ai/*", "https://chatgpt.com/*"];
const HOST = "com.pcpcchen.smartscreen_claude";

export function createBillingSync(api, {timeoutMs = 15_000, retryMs = 500, now = Date.now} = {}) {
    let running = false;
    const enabled = async () => Boolean((await api.storage.local.get("billingEnabled")).billingEnabled);
    const bounded = async promise => {
        let timer;
        try {
            return await Promise.race([promise, new Promise((_, reject) => {
                timer = setTimeout(() => reject(Error("訂閱日期同步逾時")), timeoutMs);
            })]);
        } finally { clearTimeout(timer); }
    };

    async function closeOwned() {
        const {billingFlight: flight} = await api.storage.session.get("billingFlight");
        if (!flight) return;
        try {
            const tab = await api.tabs.get(flight.tabId);
            // Only close the exact tab we created, including an untouched login
            // redirect. Keep any tab the user has selected, even if now inactive.
            if (!tab.active && !flight.touched) await api.tabs.remove(tab.id);
        } catch { /* Already closed. */ }
        await api.storage.session.remove("billingFlight");
    }

    async function read(provider, windowId) {
        const tab = await api.tabs.create({windowId, url: BILLING_PAGES[provider], active: false});
        await api.storage.session.set({billingFlight: {provider, tabId: tab.id}});
        const until = now() + timeoutMs;
        while (now() < until && await enabled()) {
            const {billingFlight: flight} = await api.storage.session.get("billingFlight");
            if (!flight || flight.provider !== provider) throw Error("訂閱日期頁面已關閉");
            const current = await api.tabs.get(flight.tabId);
            if (current.status !== "loading" && current.url && !isBillingPage(provider, current.url)) {
                throw Error("請先登入官方帳單頁");
            }
            try {
                const [{result} = {}] = await bounded(api.scripting.executeScript({
                    target: {tabId: flight.tabId}, func: readSubscriptionLines, args: [provider],
                }));
                const date = Array.isArray(result) ? parseSubscription(result) : null;
                if (date) return date;
            } catch { /* Initial navigation/SPA hydration may still be loading. */ }
            await new Promise(resolve => setTimeout(resolve, retryMs));
        }
        throw Error("未讀到訂閱日期，請確認已登入官方帳單頁");
    }

    async function run() {
        if (running) return;
        running = true;
        try {
            if (!await enabled()) return;
            await api.alarms.create(CLEANUP_ALARM, {delayInMinutes: 2});
            await closeOwned(); // Recover a temporary tab left by an evicted worker.
            const windows = await api.windows.getAll({windowTypes: ["normal"]});
            const window = windows.find(w => w.focused) || windows[0];
            for (const provider of ["chatgpt", "claude"]) {
                if (!await enabled()) break;
                let record;
                try {
                    const origin = provider === "chatgpt" ? BILLING_ORIGINS[1] : BILLING_ORIGINS[0];
                    if (!window) throw Error("請先開啟 Chrome 視窗，之後會自動重試");
                    if (!await api.permissions.contains({origins: [origin]})) throw Error("需要允許此網站的存取權");
                    const date = await read(provider, window.id);
                    if (!await enabled()) break;
                    const response = await bounded(api.runtime.sendNativeMessage(HOST, {
                        type: "subscription", provider, ...date,
                    }));
                    if (!response?.ok) throw Error("本機訂閱日期橋接未更新");
                    record = {...date, checkedAt: now(), ok: true};
                } catch (error) {
                    if (!await enabled()) break;
                    record = {checkedAt: now(), ok: false,
                        error: String(error?.message || "同步失敗").slice(0, 160)};
                    try {
                        await bounded(api.runtime.sendNativeMessage(HOST, {type: "subscription_error", provider}));
                    } catch { /* The date ages to STALE even when the bridge is down. */ }
                } finally {
                    await closeOwned();
                }
                const {billingResults = {}} = await api.storage.local.get("billingResults");
                await api.storage.local.set({billingResults: {...billingResults, [provider]: record}});
            }
        } finally {
            await closeOwned();
            await api.alarms.clear(CLEANUP_ALARM);
            running = false;
        }
    }

    async function enable() {
        if (!await api.permissions.contains({origins: BILLING_ORIGINS})) {
            throw Error("請先允許 ChatGPT 和 Claude 的網站存取權");
        }
        await api.storage.local.set({billingEnabled: true});
        await api.alarms.create(BILLING_ALARM, {periodInMinutes: 360});
        await run();
    }

    async function disable() {
        await api.storage.local.set({billingEnabled: false});
        await api.alarms.clear(BILLING_ALARM);
        // A running task checks enabled before sending a snapshot, then cleans up.
        if (!running) await closeOwned();
    }

    async function restore() {
        if (await enabled()) {
            if (!await api.alarms.get(BILLING_ALARM)) {
                await api.alarms.create(BILLING_ALARM, {delayInMinutes: 1, periodInMinutes: 360});
            }
        }
    }

    async function replaced(addedId, removedId) {
        const {billingFlight: flight} = await api.storage.session.get("billingFlight");
        if (flight?.tabId === removedId) {
            await api.storage.session.set({billingFlight: {...flight, tabId: addedId}});
        }
    }

    async function activated(info) {
        const {billingFlight: flight} = await api.storage.session.get("billingFlight");
        if (flight?.tabId === info.tabId) {
            await api.storage.session.set({billingFlight: {...flight, touched: true}});
        }
    }

    async function alarm(alarm) {
        if (alarm.name === BILLING_ALARM) await run();
        if (alarm.name === CLEANUP_ALARM && !running) {
            await closeOwned();
            await api.alarms.clear(CLEANUP_ALARM);
        }
    }
    return {enable, disable, run, restore, replaced, activated, alarm};
}
