import test from "node:test";
import assert from "node:assert/strict";
import {ALARM, CLAUDE_ORIGIN, createSync} from "../chrome-claude/sync.mjs";

const URL = "https://claude.ai/settings/usage";
function fixture(timeout = 100) {
    const data = {};
    const tabs = new Map([[1, {id: 1, windowId: 10, url: URL, active: true, discarded: false}]]);
    const calls = {reads: 0, writes: 0, reloads: 0, discards: 0, creates: 0, badge: "", alarms: 0};
    let time = 1_000;
    let reader = async () => [{result: {seven_day: {used: 44, reset: null}}}];
    let sender = async () => ({ok: true});
    const api = {
        permissions: {request: async ({origins}) => {
            assert.deepEqual(origins, [CLAUDE_ORIGIN]);
            calls.permissionRequests = (calls.permissionRequests || 0) + 1;
            return true;
        }},
        storage: {session: {
            get: async key => ({[key]: structuredClone(data[key])}),
            set: async values => Object.assign(data, structuredClone(values)),
            remove: async keys => { for (const key of [keys].flat()) delete data[key]; },
        }},
        action: {
            setBadgeText: async ({text}) => { calls.badge = text; },
            setTitle: async ({title}) => { calls.title = title; },
        },
        alarms: {
            clear: async () => { calls.alarms = 0; },
            create: async () => { calls.alarms = 1; },
        },
        tabs: {
            get: async id => { if (!tabs.has(id)) throw Error("No tab"); return {...tabs.get(id)}; },
            create: async options => {
                calls.creates++;
                for (const tab of tabs.values()) tab.active = false;
                tabs.set(2, {id: 2, ...options});
                return {...tabs.get(2)};
            },
            remove: async id => { tabs.delete(id); },
            discard: async id => {
                assert.equal(tabs.get(id).active, false, "must not discard an active tab");
                assert.equal(tabs.get(id).url, URL, "must only discard the authorized usage page");
                tabs.get(id).discarded = true;
                calls.discards++;
            },
            reload: async id => {
                calls.reloads++;
                tabs.get(id).discarded = false;
            },
        },
        scripting: {executeScript: async () => { calls.reads++; return reader(); }},
        runtime: {
            getURL: file => `chrome-extension://test/${file}`,
            sendNativeMessage: async () => { calls.writes++; return sender(); },
        },
    };
    const newWorker = () => createSync(api, () => time, timeout);
    const sync = newWorker();
    return {api, sync, newWorker, data, tabs, calls,
        advance: (ms = 60_000) => { time += ms; },
        reader: fn => { reader = fn; }, sender: fn => { sender = fn; },
        start: () => sync.toggle(tabs.get(1)),
        tick: worker => worker.alarm({name: ALARM}),
    };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("1000 cycles and worker restarts keep one companion, one state, and discard every snapshot", async () => {
    const f = fixture();
    await f.start();
    for (let i = 0; i < 1000; i++) {
        f.advance();
        const worker = f.newWorker();
        await f.tick(worker);
        await worker.updated(1, {status: "complete"});
        // Extra complete/discard notifications must not recursively read or reload.
        await worker.updated(1, {status: "complete", discarded: true});
        assert.equal(f.data.sync.flight, null);
        assert.equal(f.tabs.get(1).discarded, true);
    }
    assert.equal(f.calls.reads, 1001);
    assert.equal(f.calls.writes, 1001);
    assert.equal(f.calls.discards, 1001);
    assert.equal(f.calls.reloads, 1000);
    assert.equal(f.calls.creates, 1);
    assert.equal(f.tabs.size, 2);
    assert.deepEqual(Object.keys(f.data), ["sync"]);
    assert.ok(JSON.stringify(f.data).length < 250);
});

test("duplicate load notifications and alarms cannot overlap a pending read", async () => {
    const f = fixture();
    await f.start();
    f.advance();
    await f.tick(f.sync);
    let finish;
    f.reader(() => new Promise(resolve => { finish = resolve; }));
    const pending = f.sync.updated(1, {status: "complete"});
    await flush();
    await Promise.all([f.sync.updated(1, {status: "complete"}), f.tick(f.sync)]);
    assert.equal(f.calls.reads, 2);
    assert.equal(f.calls.reloads, 1);
    finish([{result: {seven_day: {used: 45}}}]);
    await pending;
    assert.equal(f.calls.writes, 2);
});

test("native failure releases the page and next minute recovers", async () => {
    const f = fixture();
    f.sender(async () => { throw Error("bridge missing"); });
    await f.start();
    assert.equal(f.calls.badge, "!");
    assert.equal(f.tabs.get(1).discarded, true);
    f.sender(async () => ({ok: true}));
    f.advance();
    await f.tick(f.sync);
    await f.sync.updated(1, {status: "complete"});
    assert.equal(f.calls.badge, "ON");
});

test("hung reader times out, unloads its document, and releases the lock", async () => {
    const f = fixture(10);
    f.reader(() => new Promise(() => {}));
    await f.start();
    assert.equal(f.calls.badge, "!");
    assert.equal(f.tabs.get(1).discarded, true);
    f.reader(async () => [{result: {seven_day: {used: 44}}}]);
    f.advance();
    await f.tick(f.sync);
    await f.sync.updated(1, {status: "complete"});
    assert.equal(f.calls.badge, "ON");
});

test("hung native message is bounded and does not block the next cycle", async () => {
    const f = fixture(10);
    f.sender(() => new Promise(() => {}));
    await f.start();
    assert.equal(f.data.sync.flight, null);
    assert.equal(f.tabs.get(1).discarded, true);
    f.sender(async () => ({ok: true}));
    f.advance();
    await f.tick(f.sync);
    await f.sync.updated(1, {status: "complete"});
    assert.equal(f.calls.badge, "ON");
});

test("active page is retained until user switches tabs", async () => {
    const f = fixture();
    f.reader(async () => {
        f.tabs.get(1).active = true;
        return [{result: {seven_day: {used: 44}}}];
    });
    await f.start();
    assert.equal(f.calls.discards, 0);
    f.tabs.get(1).active = false;
    await f.sync.activated({tabId: 2});
    assert.equal(f.calls.discards, 1);
});

test("navigation to a chat stops sync without discarding the chat", async () => {
    const f = fixture();
    await f.start();
    f.tabs.get(1).url = "https://claude.ai/chat/example";
    await f.sync.updated(1, {url: f.tabs.get(1).url});
    assert.equal(f.data.sync, undefined);
    assert.equal(f.calls.discards, 1);
    assert.equal(f.tabs.size, 1);
    assert.equal(f.calls.alarms, 0);
});

test("closing companion stops sync and removes the alarm", async () => {
    const f = fixture();
    await f.start();
    f.tabs.delete(2);
    await f.sync.removed(2);
    assert.equal(f.data.sync, undefined);
    assert.equal(f.calls.alarms, 0);
});

test("stop during injection prevents a late snapshot from reaching the native host", async () => {
    const f = fixture();
    let finish;
    f.reader(() => new Promise(resolve => { finish = resolve; }));
    const pending = f.start();
    await flush();
    await f.sync.toggle(f.tabs.get(2));
    finish([{result: {seven_day: {used: 44}}}]);
    await pending;
    assert.equal(f.calls.writes, 0);
    assert.equal(f.calls.badge, "");
    assert.equal(f.data.sync, undefined);
});

test("new worker recovers a load whose previous worker never received completion", async () => {
    const f = fixture();
    await f.start();
    f.advance();
    await f.tick(f.sync);
    const worker = f.newWorker();
    await f.tick(worker);
    assert.equal(f.calls.reloads, 1);
    f.advance();
    await f.tick(worker);
    assert.equal(f.calls.reloads, 2);
    await worker.updated(1, {status: "complete"});
    assert.equal(f.tabs.get(1).discarded, true);
});

test("1000 discard replacements retain the new tab ID across worker restarts", async () => {
    const f = fixture();
    let nextTab = 10;
    const discard = f.api.tabs.discard;
    f.api.tabs.discard = async id => {
        await discard(id);
        const replacement = {...f.tabs.get(id), id: nextTab++};
        f.tabs.delete(id);
        f.tabs.set(replacement.id, replacement);
        // Simulate a delayed onReplaced notification: discard's return value
        // must suffice to save the new ID, and the later event must be harmless.
        return replacement;
    };
    await f.start();
    for (let i = 0; i < 1000; i++) {
        f.advance();
        const worker = f.newWorker();
        const oldId = f.data.sync.tabId;
        await f.tick(worker);
        await worker.updated(oldId, {status: "complete"});
        assert.notEqual(f.data.sync.tabId, oldId);
        await worker.replaced(f.data.sync.tabId, oldId);
        assert.equal(f.tabs.get(f.data.sync.tabId).discarded, true);
        assert.equal(f.tabs.size, 2);
    }
    assert.equal(f.calls.writes, 1001);
    assert.equal(f.calls.permissionRequests, 1);
    assert.equal(f.calls.badge, "ON");
});

test("onReplaced arrives before discard resolves", async () => {
    const f = fixture();
    const discard = f.api.tabs.discard;
    f.api.tabs.discard = async id => {
        await discard(id);
        const tab = {...f.tabs.get(id), id: id + 10};
        f.tabs.delete(id);
        f.tabs.set(tab.id, tab);
        await f.sync.replaced(tab.id, id);
        return tab;
    };
    await f.start();
    assert.equal(f.data.sync.tabId, 11);
    f.advance();
    await f.tick(f.sync);
    await f.sync.updated(11, {status: "complete"});
    assert.equal(f.data.sync.tabId, 21);
    assert.equal(f.calls.writes, 2);
});

test("denied optional Claude origin never starts a page or alarm", async () => {
    const f = fixture();
    f.api.permissions.request = async () => false;
    await f.start();
    assert.equal(f.data.sync, undefined);
    assert.equal(f.calls.creates, 0);
    assert.equal(f.calls.alarms, 0);
    assert.equal(f.calls.writes, 0);
    assert.equal(f.calls.badge, "!");
});

test("replacement during DOM read invalidates the old document snapshot", async () => {
    const f = fixture();
    let finish;
    f.reader(() => new Promise(resolve => { finish = resolve; }));
    const pending = f.start();
    await flush();
    f.tabs.set(11, {...f.tabs.get(1), id: 11});
    f.tabs.delete(1);
    await f.sync.replaced(11, 1);
    finish([{result: {seven_day: {used: 44}}}]);
    await pending;
    assert.equal(f.calls.writes, 0);
    assert.equal(f.data.sync.tabId, 11);
    assert.equal(f.data.sync.flight, null);
});

test("wake error includes the concrete reason in the visible title", async () => {
    const f = fixture();
    await f.start();
    f.api.tabs.reload = async () => { throw Error("No tab with id: 123"); };
    f.advance();
    await f.tick(f.sync);
    assert.match(f.calls.title, /喚醒.*No tab with id: 123/);
});
