import {isUsagePage, readUsagePage, toPayload} from "./usage-page.mjs";

export const ALARM = "claude-usage-sync";
const HOST = "com.pcpcchen.smartscreen_claude";
const DEADLINE = 45_000;

export function createSync(api, now = Date.now, operationTimeout = 15_000) {
    // Fixed-size state only. Session storage survives service-worker suspension.
    let reading = false;
    let scheduling = false;
    let toggling = false;
    let sequence = 0;
    const nextId = () => `${now()}-${++sequence}`;
    const get = async () => (await api.storage.session.get("sync")).sync;
    const save = sync => api.storage.session.set({sync});
    const bounded = async promise => {
        let timer;
        try {
            return await Promise.race([promise, new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error("Sync timed out")), operationTimeout);
            })]);
        } finally { clearTimeout(timer); }
    };
    const badge = async (text, title) => {
        await api.action.setBadgeText({text});
        await api.action.setTitle({title});
    };
    const matches = async (run, flight) => {
        const current = await get();
        return current?.id === run.id &&
            (flight === undefined || current.flight?.id === flight.id);
    };

    async function discardUsage(run) {
        const tab = await api.tabs.get(run.tabId);
        // Never discard a chat, another tab, or the page the user is looking at.
        if (isUsagePage(tab.url) && !tab.active && !tab.discarded) {
            await api.tabs.discard(run.tabId);
        }
    }
    async function release(run) {
        if (await matches(run)) await discardUsage(run);
    }

    async function stop(run = undefined) {
        if (run && !await matches(run)) return;
        const current = await get();
        await api.storage.session.remove(["sync", "usageTab"]);
        await api.alarms.clear(ALARM);
        await badge("", "SmartScreen · 在 Claude 用量頁點一下開始同步");
        if (current) {
            try { await discardUsage(current); } catch { /* Tab already closed. */ }
        }
        if (current?.statusTabId !== undefined) {
            try {
                const tab = await api.tabs.get(current.statusTabId);
                if (tab.url === api.runtime.getURL("syncing.html")) await api.tabs.remove(tab.id);
            } catch { /* The user may already have closed the companion tab. */ }
        }
    }

    async function read(run, flight) {
        if (reading) return;
        reading = true;
        try {
            if (!await matches(run, flight)) return;
            const tab = await api.tabs.get(run.tabId);
            if (!isUsagePage(tab.url)) return await stop(run);
            await save({...run, flight: {...flight, phase: "reading"}});
            const [{result} = {}] = await bounded(api.scripting.executeScript({
                target: {tabId: run.tabId}, func: readUsagePage,
            }));
            if (!await matches(run, flight)) return;
            // The user can navigate within the SPA while the DOM reader waits.
            if (!isUsagePage((await api.tabs.get(run.tabId)).url)) return await stop(run);
            if (!result) throw new Error("Quota is not available");
            const response = await bounded(api.runtime.sendNativeMessage(HOST, toPayload(result)));
            if (!await matches(run, flight)) return;
            if (!response?.ok) throw new Error("Local import failed");
            await save({...run, flight: null, lastSyncedAt: now()});
            await badge("ON", "Claude 用量已同步 · 背景頁同步後休眠 · 點一下停止");
        } catch {
            if (await matches(run, flight)) {
                await save({...run, flight: null});
                await badge("!", "同步失敗 · 下分鐘重試 · 檢查登入或本機橋接");
            }
        } finally {
            // Also release failures, so a broken login/bridge cannot pin the SPA.
            try { await release(run); } catch { /* Closed/activated during cleanup. */ }
            reading = false;
        }
    }

    async function toggle(tab) {
        if (toggling) return;
        toggling = true;
        try {
            const current = await get();
            if (current) return await stop(current);
            if (!isUsagePage(tab.url)) {
                await badge("?", "請在 https://claude.ai/settings/usage 頁面啟動同步");
                return;
            }
            const flight = {id: nextId(), startedAt: now(), phase: "loading"};
            const run = {id: nextId(), tabId: tab.id, flight};
            // A minimized window's selected tab is still active. Select this
            // static, timer-free companion so the usage tab can be discarded.
            await save(run);
            const status = await api.tabs.create({
                windowId: tab.windowId, url: api.runtime.getURL("syncing.html"), active: true,
            });
            if (!await matches(run)) {
                await api.tabs.remove(status.id);
                return;
            }
            run.statusTabId = status.id;
            await save(run);
            await api.alarms.create(ALARM, {periodInMinutes: 1});
            toggling = false;
            await read(run, flight);
        } catch {
            await stop();
            await badge("!", "無法啟動同步 · 請回到 Claude 用量頁重試");
        } finally {
            toggling = false;
        }
    }

    async function alarm(alarm) {
        if (alarm.name !== ALARM || scheduling || reading) return;
        scheduling = true;
        try {
            const run = await get();
            if (!run) return await stop();
            const tab = await api.tabs.get(run.tabId);
            if (!isUsagePage(tab.url)) return await stop(run);
            if (run.flight && now() - run.flight.startedAt < DEADLINE) return;
            // A hung load is replaced on the next alarm, with no retry queue.
            const flight = {id: nextId(), startedAt: now(), phase: "loading"};
            await save({...run, flight});
            await bounded(api.tabs.reload(run.tabId));
        } catch {
            const run = await get();
            if (run) {
                await save({...run, flight: null});
                try { await release(run); } catch { /* May be closed. */ }
                await badge("!", "同步失敗 · 請檢查 Claude 用量頁");
            }
        } finally {
            scheduling = false;
        }
    }

    async function updated(tabId, change) {
        try {
            const run = await get();
            if (!run || run.tabId !== tabId) return;
            if (change.url && !isUsagePage(change.url)) return await stop(run);
            // Discard also emits updates. Only an explicitly started load is
            // read; cleanup never triggers a recursive read/reload loop.
            if (change.status === "complete" && run.flight?.phase === "loading") {
                await read(run, run.flight);
            }
        } catch { /* Tab disappeared or extension was reloaded. */ }
    }

    async function removed(tabId) {
        try {
            const run = await get();
            if (run && [run.tabId, run.statusTabId].includes(tabId)) await stop(run);
        } catch { /* Already stopped. */ }
    }

    async function activated(info) {
        try {
            const run = await get();
            if (run && info.tabId !== run.tabId && !run.flight) await release(run);
        } catch { /* Switching/closing tabs during cleanup is harmless. */ }
    }

    return {toggle, alarm, updated, removed, activated};
}
