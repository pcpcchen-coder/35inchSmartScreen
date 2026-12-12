import test from "node:test";
import assert from "node:assert/strict";
import {BILLING_PAGES} from "../chrome-claude/subscription-page.mjs";
import {BILLING_ALARM, BILLING_ORIGINS, CLEANUP_ALARM, createBillingSync} from "../chrome-claude/billing-sync.mjs";

function fixture(options = {}) {
    const local = {}, session = {}, tabs = new Map(), alarms = new Map();
    const calls = {created:0, closed:0, native:[], maxOpen:0, permissions:[]};
    let id = 10;
    const store = data => ({
        get: async key => Object.fromEntries([key].flat().map(k => [k,structuredClone(data[k])])),
        set: async values => Object.assign(data,structuredClone(values)),
        remove: async key => { delete data[key]; },
    });
    const api = {
        windows: {getAll: async () => [{id: 1, focused: true}]},
        storage: {local:store(local),session:store(session)},
        permissions: {contains:async value => { calls.permissions.push(value); return true; }},
        alarms: {
            get:async key => alarms.get(key),
            create:async (key,value) => { alarms.set(key,value); },
            clear:async key => { alarms.delete(key); },
        },
        tabs: {
            create:async options => {
                assert.equal(options.active,false);
                const tab = {id:id++, ...options, status:"complete"};
                tabs.set(tab.id,tab); calls.created++;
                calls.maxOpen=Math.max(calls.maxOpen,tabs.size);
                return tab;
            },
            get:async id => { if (!tabs.has(id)) throw Error("No tab"); return {...tabs.get(id)}; },
            remove:async id => { tabs.delete(id); calls.closed++; },
        },
        scripting: {executeScript:async ({args:[provider]}) => [{result:[provider === "chatgpt" ?
            "你的方案將於 2027年2月8日 自動續訂" : "您的訂閱將於 2027年2月5日 取消。"]}]},
        runtime: {sendNativeMessage:async (_host,message) => { calls.native.push(message); return {ok:true}; }},
    };
    const factory = () => createBillingSync(api,{timeoutMs:20,retryMs:1,...options});
    return {api,local,session,tabs,alarms,calls,factory,sync:factory()};
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("enable synchronizes both providers in sequence, closes every temporary tab, and schedules six hours", async () => {
    const f=fixture();
    await f.sync.enable();
    assert.equal(f.local.billingEnabled,true);
    assert.equal(f.alarms.get(BILLING_ALARM).periodInMinutes,360);
    assert.equal(f.local.billingResults.chatgpt.date,"2027-02-08");
    assert.equal(f.local.billingResults.claude.event,"ends");
    assert.equal(f.calls.maxOpen,1);
    assert.equal(f.calls.created,2);
    assert.equal(f.calls.closed,2);
    assert.equal(f.tabs.size,0);
    assert.equal(f.session.billingFlight,undefined);
    assert.equal(f.alarms.has(CLEANUP_ALARM),false);
    assert.deepEqual(f.calls.native.map(x=>x.provider),["chatgpt","claude"]);
    assert.ok(f.calls.native.every(x=>Object.keys(x).sort().join() === "date,event,provider,type"));
});

test("concurrent triggers do not duplicate pages or native writes", async () => {
    const f=fixture();
    f.local.billingEnabled=true;
    await Promise.all([f.sync.run(),f.sync.run(),f.sync.alarm({name:BILLING_ALARM})]);
    assert.equal(f.calls.created,2);
    assert.equal(f.calls.native.length,2);
});

test("one provider failing does not block the other, and temporary pages are cleaned up", async () => {
    const f=fixture();
    f.api.scripting.executeScript=async ({args:[provider]})=>[{result:provider === "chatgpt" ? [] :
        ["Your subscription ends February 5, 2027"]}];
    await f.sync.enable();
    assert.equal(f.local.billingResults.chatgpt.ok,false);
    assert.equal(f.local.billingResults.claude.ok,true);
    assert.equal(f.tabs.size,0);
    assert.equal(f.calls.native[0].type,"subscription_error");
});

test("denied permission does not enable or create a billing tab", async () => {
    const f=fixture();
    f.api.permissions.contains=async()=>false;
    await assert.rejects(f.sync.enable(),/存取權/);
    assert.equal(f.local.billingEnabled,undefined);
    assert.equal(f.calls.created,0);
});

test("restore recreates the alarm without opening permanent billing tabs", async () => {
    const f=fixture();
    f.local.billingEnabled=true;
    await f.sync.restore();
    assert.equal(f.alarms.get(BILLING_ALARM).delayInMinutes,1);
    assert.equal(f.calls.created,0);
    await f.sync.disable();
    assert.equal(f.alarms.has(BILLING_ALARM),false);
});

test("a temporary tab selected by the user is retained", async () => {
    const f=fixture();
    const reader=f.api.scripting.executeScript;
    f.api.scripting.executeScript=async options=>{
        const tab=f.tabs.get(options.target.tabId);
        tab.active=true;
        return reader(options);
    };
    await f.sync.enable();
    assert.equal(f.calls.closed,0);
    assert.equal(f.tabs.size,2);
});

test("login redirect never imports a date and closes only an untouched billing page", async () => {
    const f=fixture();
    const create=f.api.tabs.create;
    f.api.tabs.create=async options=>{
        const tab=await create(options);
        tab.url=options.url.startsWith("https://chatgpt.com") ? "https://chatgpt.com/auth/login" : options.url;
        return tab;
    };
    await f.sync.enable();
    assert.equal(f.local.billingResults.chatgpt.ok,false);
    assert.equal(f.local.billingResults.claude.ok,true);
    // An untouched login redirect must not accumulate one page every six hours.
    assert.equal(f.tabs.size,0);
});

test("disable during a pending DOM read cancels import and cleans up", async () => {
    const f=fixture();
    let finish;
    f.api.scripting.executeScript=()=>new Promise(resolve=>{finish=resolve;});
    const pending=f.sync.enable();
    await flush();
    await f.sync.disable();
    finish([{result:["Your plan renews February 8, 2027"]}]);
    await pending;
    assert.equal(f.calls.native.length,0);
    assert.equal(f.tabs.size,0);
});

test("worker eviction cleanup recovers an owned inactive billing tab", async () => {
    const f=fixture();
    f.tabs.set(99,{id:99,active:false,url:BILLING_PAGES.claude});
    f.session.billingFlight={provider:"claude",tabId:99};
    await f.sync.alarm({name:CLEANUP_ALARM});
    assert.equal(f.tabs.size,0);
    assert.equal(f.session.billingFlight,undefined);
});

test("loading about:blank is retried until the expected billing document is ready", async () => {
    const f=fixture();
    const get=f.api.tabs.get;
    let first=true;
    f.api.tabs.get=async id=>first ? (first=false,{id,url:"about:blank",status:"loading"}) : get(id);
    await f.sync.enable();
    assert.equal(f.local.billingResults.chatgpt.ok,true);
    assert.equal(f.local.billingResults.claude.ok,true);
});

test("a tab touched by the user is retained even after they switch away", async () => {
    const f=fixture();
    const reader=f.api.scripting.executeScript;
    f.api.scripting.executeScript=async options=>{
        await f.sync.activated({tabId:options.target.tabId});
        return reader(options);
    };
    await f.sync.enable();
    assert.equal(f.calls.closed,0);
    assert.equal(f.tabs.size,2);
});

test("background Chrome without a normal window never opens a new window/tab", async () => {
    const f=fixture();
    f.api.windows.getAll=async()=>[];
    await f.sync.enable();
    assert.equal(f.calls.created,0);
    assert.equal(f.local.billingResults.chatgpt.ok,false);
    assert.equal(f.local.billingResults.claude.ok,false);
});

test("100 scheduled runs and worker recreations keep no billing tabs or history", async () => {
    const f=fixture();
    f.local.billingEnabled=true;
    for (let i=0;i<100;i++) {
        await f.factory().alarm({name:BILLING_ALARM});
        assert.equal(f.tabs.size,0);
        assert.equal(f.session.billingFlight,undefined);
        assert.equal(Object.keys(f.local.billingResults).length,2);
    }
    assert.equal(f.calls.maxOpen,1);
    assert.equal(f.calls.created,200);
    assert.equal(f.calls.closed,200);
});
